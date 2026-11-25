# Bash port of checks/CompletionCheck.ps1, in perl (JSON::PP and IPC::Open2 ship with perl). Reads the changed paths
# on stdin; prints one of:
#   pass <reason>
#   no-check  then the message
#   block <true|false>  then the unchecked paths, a blank line, and the reason
#   perl -e "$HK_GATE_PERL" <root> <baseline head> <current head>

HK_GATE_PERL='
use strict; use warnings; use JSON::PP; use File::Glob qw(bsd_glob); use IPC::Open2;
my ($root, $base, $head) = @ARGV;
my $json = JSON::PP->new->utf8;
sub slurp { my $f = shift; open(my $h, "<:raw", $f) or return undef; local $/; my $t = <$h>; close $h; $t =~ s/^\xEF\xBB\xBF//; $t }
my @paths = grep { length } map { s/\r?\n$//r } <STDIN>;
my $cfg = $json->decode(slurp("$root/.agents/harness/scopes.json") // die "no scopes.json\n");
my $pattern = $cfg->{productPaths} || q{^(?!\.agents/|\.claude/|\.codex/|\.git/).+};
my @product = grep { /$pattern/ } @paths;
if (!@product) { print "pass no-product-change\n"; exit 0 }
my %cmds = %{ $cfg->{commands} || {} };
my @owned;
for my $s (@{ $cfg->{scopes} || [] }) { for my $p (@{ $s->{paths} || [] }) { (my $q = $p) =~ s{/+$}{}; push @owned, [$q, $s->{verification} || []] } }
for my $d (@{ $cfg->{derived} || [] }) {
    for my $dir (bsd_glob("$root/$d->{pathGlob}")) { next unless -d $dir; (my $rel = $dir) =~ s{^\Q$root\E/}{}; push @owned, [$rel, $d->{verification} || []] }
}
my $depth = sub { scalar(() = $_[0] =~ m{/}g) };
@owned = sort { $depth->($b->[0]) <=> $depth->($a->[0]) } @owned;
my (@owed, %seen, @covered, @tasks, $verify);
# A file named by the writes of an open task is owed the accept commands of that task; the verification of its scope only for the rest (HK_TASK_ACCEPT: path, task, command per line).
my %acc;
for (split /\n/, $ENV{HK_TASK_ACCEPT} // "") { my ($ap, $at, $ac) = split /\t/, $_, 3; push @{ $acc{$ap} }, [$at, $ac] if defined $ac }
for my $p (@product) {
    my $hit = 0;
    for my $a (@{ $acc{$p} || [] }) { $hit = 1; push @tasks, $a->[0] unless grep { $_ eq $a->[0] } @tasks; push @owed, "task $a->[0] ($a->[1])" unless $seen{"task:$a->[1]"}++ }
    if (!$hit) {
        my ($o) = grep { $p eq $_->[0] || index($p, "$_->[0]/") == 0 } @owned;
        for my $v ($o ? @{ $o->[1] } : ()) { next unless $cmds{$v} && !$cmds{$v}{full}; $hit = 1; $verify = 1; push @owed, "$v ($cmds{$v}{command})" unless $seen{$v}++ }
    }
    push @covered, $p if $hit;
}
if (!@owed) {
    my @show = @product[0 .. ($#product < 3 ? $#product : 3)];
    my $list = join(", ", @show) . (@product > 4 ? " and " . (@product - 4) . " more" : "");
    print "no-check\nproduct files changed ($list) but no scope in .agents/harness/scopes.json names a verification command for them, so there is nothing to ask for. Add one, and this gate asks for it.\n";
    exit 0;
}
my @sorted = sort @covered;
my @present = grep { -f "$root/$_" } @sorted;
my %blob;
if (@present) {
    my $pid = open2(my $out, my $in, "git", "-C", $root, "hash-object", "--stdin-paths");
    print $in "$_\n" for @present; close $in;
    my @ids = map { s/\r?\n$//r } <$out>; waitpid($pid, 0);
    die "hash-object\n" unless @ids == @present;
    @blob{@present} = @ids;
}
my %current = map { (($blob{$_} // "-") . " $_") => $_ } @sorted;
my %latest;
for my $name ("events.1.jsonl", "events.jsonl") {
    my $log = slurp("$root/.agents/metrics/$name");
    next unless defined $log;
    for my $line (split /\n/, $log) {
        next unless index($line, "\"hook\":\"check\"") >= 0;
        my $e = eval { $json->decode($line) } or next;
        next unless ($e->{base} // "") eq ".";
        my $cmd = $e->{command} // "";
        for my $f (@{ $e->{files} || [] }) {
            next unless exists $current{$f};
            $latest{$f}{$cmd} = $e if !$latest{$f}{$cmd} || $latest{$f}{$cmd}{time} le $e->{time};
        }
    }
}
# Every command recorded against the current content of a file must have passed at its latest run.
my (@unchecked, $failed);
for my $line (sort { $current{$a} cmp $current{$b} } keys %current) {
    my $runs = $latest{$line};
    if (!$runs) { push @unchecked, $current{$line}; next }
    my ($bad) = grep { $_->{decision} ne "passed" } map { $runs->{$_} } sort keys %$runs;
    next unless $bad;
    push @unchecked, $current{$line};
    $failed //= $bad;
}
if (!@unchecked) { print "pass existing-checks-passed\n"; exit 0 }
my $bf = ($base && $head && $base ne $head) ? " -Base " . substr($base, 0, 12) : "";
my $list = join("\n", map { "  - $_" } @unchecked[0 .. ($#unchecked < 11 ? $#unchecked : 11)]);
$list .= "\n  ... and " . (@unchecked - 12) . " more" if @unchecked > 12;
my $failedLine = $failed ? "\nThe last recorded check of these files failed: $failed->{command} exited " . ($failed->{decision} eq "timeout" ? "on timeout" : $failed->{exit}) . ". Fix it and run the command again, or say why it cannot pass and stop again." : "";
my $how = join("\n", ($verify ? ("  sh .claude/scripts/workflow/workflow verify -Execute$bf", "(under PowerShell: pwsh .claude/scripts/workflow/workflow.ps1 verify -Execute$bf)") : ()), map { ("  sh .claude/scripts/workflow/workflow tasks accept $_", "(under PowerShell: pwsh .claude/scripts/workflow/workflow.ps1 tasks accept $_)") } @tasks);
binmode STDOUT, ":raw";
print "block " . ($failed ? "true" : "false") . "\n" . join("\n", @unchecked) . "\n\n";
print "Product files changed in this session and no recorded check ran after the last change:\n$list\nFrom the repository root, run:\n$how\nIt runs " . join("; ", @owed) . " and records the command, exit code and duration. A command run by hand is not recorded.$failedLine\nThis gate blocks once per stop; if the check cannot run here, say so and stop again.";
'
