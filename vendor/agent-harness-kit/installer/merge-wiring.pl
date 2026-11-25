# install.ps1's Merge-HookWiring for the bash installer: the kit's hook entries added once, superseded kit entries
# removed, every other key kept in its place. Hand-rolled JSON so key order survives (core perl has no ordered hash)
# and the output has the bytes PowerShell's installer writes (ConvertTo-StableJson).
#   perl merge-wiring.pl <kit wiring.json> <target wiring.json> <kit hook name>...   prints "<added> <removed> <deny rules added>"
use strict; use warnings;

my ($kitFile, $targetFile, @names) = @ARGV;
sub slurp { my $f = shift; open my $h, '<:raw', $f or die "cannot read $f\n"; local $/; my $s = <$h>; $s =~ s/^\xEF\xBB\xBF//; $s }

sub parse {
    my ($s) = @_; my $i = 0;
    my $ws = sub { $i++ while $i < length($s) && substr($s, $i, 1) =~ /\s/ };
    my $value;
    my $string = sub {
        $i++; my $out = '';
        while (1) {
            die "unterminated string\n" if $i >= length $s;
            my $c = substr($s, $i++, 1);
            return ['str', $out] if $c eq '"';
            if ($c eq '\\') {
                my $e = substr($s, $i++, 1);
                if ($e eq 'u') { my $hex = substr($s, $i, 4); $i += 4; my $cp = hex $hex;
                    if ($cp >= 0xD800 && $cp <= 0xDBFF && substr($s, $i, 2) eq '\\u') { my $lo = hex substr($s, $i + 2, 4); $i += 6; $cp = 0x10000 + (($cp - 0xD800) << 10) + ($lo - 0xDC00) }
                    my $ch = chr $cp; utf8::encode($ch); $out .= $ch }
                else { $out .= { '"' => '"', '\\' => '\\', '/' => '/', b => "\b", f => "\f", n => "\n", r => "\r", t => "\t" }->{$e} // die "bad escape\n" }
            } else { $out .= $c }
        }
    };
    $value = sub {
        $ws->(); my $c = substr($s, $i, 1);
        if ($c eq '{') { $i++; my @pairs; $ws->();
            if (substr($s, $i, 1) eq '}') { $i++; return ['obj', \@pairs] }
            while (1) { $ws->(); die "key expected\n" unless substr($s, $i, 1) eq '"'; my $k = $string->()->[1]; $ws->();
                die "colon expected\n" unless substr($s, $i++, 1) eq ':'; push @pairs, [$k, $value->()]; $ws->();
                my $d = substr($s, $i++, 1); last if $d eq '}'; die "comma expected\n" unless $d eq ',' } return ['obj', \@pairs] }
        if ($c eq '[') { $i++; my @items; $ws->();
            if (substr($s, $i, 1) eq ']') { $i++; return ['arr', \@items] }
            while (1) { push @items, $value->(); $ws->(); my $d = substr($s, $i++, 1); last if $d eq ']'; die "comma expected\n" unless $d eq ',' } return ['arr', \@items] }
        return $string->() if $c eq '"';
        if (substr($s, $i) =~ /^(true|false|null)/) { $i += length $1; return ['lit', $1] }
        if (substr($s, $i) =~ /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/) { $i += length $1; return ['num', $1] }
        die "unexpected character at $i\n";
    };
    my $v = $value->(); $ws->(); die "trailing text\n" if $i < length $s; $v;
}

sub esc { my $t = shift; $t =~ s/\\/\\\\/g; $t =~ s/"/\\"/g; $t =~ s/\n/\\n/g; $t =~ s/\r/\\r/g; $t =~ s/\t/\\t/g; $t =~ s/([\x00-\x1f])/sprintf('\\u%04x', ord $1)/ge; "\"$t\"" }
sub emit {
    my ($v, $level) = @_; my $pad = "\n" . ('  ' x ($level + 1)); my $end = "\n" . ('  ' x $level);
    my $t = $v->[0];
    return esc($v->[1]) if $t eq 'str';
    return $v->[1] if $t eq 'num' || $t eq 'lit';
    if ($t eq 'obj') { return '{}' unless @{ $v->[1] }; return '{' . $pad . join(",$pad", map { esc($_->[0]) . ': ' . emit($_->[1], $level + 1) } @{ $v->[1] }) . $end . '}' }
    return '[]' unless @{ $v->[1] };
    '[' . $pad . join(",$pad", map { emit($_, $level + 1) } @{ $v->[1] }) . $end . ']';
}

sub get { my ($o, $k) = @_; return undef unless $o && $o->[0] eq 'obj'; for (@{ $o->[1] }) { return $_->[1] if $_->[0] eq $k } undef }
sub set { my ($o, $k, $v) = @_; for (@{ $o->[1] }) { if ($_->[0] eq $k) { $_->[1] = $v; return } } push @{ $o->[1] }, [$k, $v] }
sub del { my ($o, $k) = @_; $o->[1] = [grep { $_->[0] ne $k } @{ $o->[1] }] }
sub items { my $a = shift; $a && $a->[0] eq 'arr' ? @{ $a->[1] } : $a ? ($a) : () }
sub key { my $h = shift; my @p; for my $f ('command', 'args') { my $v = get($h, $f); next unless $v; push @p, $v->[0] eq 'arr' ? (map { $_->[1] } @{ $v->[1] }) : $v->[1] } join ' ', @p }

my $kit = parse(slurp($kitFile));
my $settings = -e $targetFile ? parse(slurp($targetFile)) : ['obj', []];
my $hooks = get($settings, 'hooks'); unless ($hooks) { $hooks = ['obj', []]; set($settings, 'hooks', $hooks) }
my (%kitHooks, @current);
for my $event (@{ get($kit, 'hooks')->[1] }) { for my $g (items($event->[1])) { for my $h (items(get($g, 'hooks'))) { my $k = key($h); $kitHooks{$k} = $h; push @current, $k } } }
my %isCurrent = map { $_ => 1 } @current;
sub kit_hook { my $k = shift; for my $n (@names) { return 1 if index($k, "hooks/$n.ps1") >= 0 || $k =~ /harness-hook \Q$n\E$/ } 0 }
my ($added, $removed) = (0, 0);

for my $event (@{ $hooks->[1] }) {
    my @groups;
    for my $g (items($event->[1])) {
        my @before = items(get($g, 'hooks'));
        my @keep = map { $kitHooks{key($_)} // $_ } grep { my $k = key($_); $isCurrent{$k} || !kit_hook($k) } @before;
        $removed += @before - @keep;
        if (@keep) { set($g, 'hooks', ['arr', \@keep]); push @groups, $g }
    }
    $event->[1] = ['arr', \@groups];
}
for my $event (@{ get($kit, 'hooks')->[1] }) {
    my $name = $event->[0];
    my @existing = items(get($hooks, $name));
    my %present = map { key($_) => 1 } map { items(get($_, 'hooks')) } @existing;
    for my $g (items($event->[1])) {
        my @missing = grep { !$present{key($_)} } items(get($g, 'hooks'));
        next unless @missing;
        my $copy = ['obj', []];
        my $m = get($g, 'matcher'); set($copy, 'matcher', $m) if $m;
        set($copy, 'hooks', ['arr', \@missing]);
        push @existing, $copy; $added += @missing;
    }
    set($hooks, $name, ['arr', \@existing]);
}
$hooks->[1] = [grep { scalar(items($_->[1])) } @{ $hooks->[1] }];

# Deny rules are added, never removed, as install.ps1 does.
my $denies = 0;
my $kp = get($kit, 'permissions'); my $kd = $kp ? get($kp, 'deny') : undef;
if ($kd) {
    my $sp = get($settings, 'permissions'); unless ($sp) { $sp = ['obj', []]; set($settings, 'permissions', $sp) }
    my $sd = get($sp, 'deny'); my @have = $sd ? items($sd) : ();
    my %h = map { $_->[1] => 1 } @have;
    my @new = grep { !$h{$_->[1]} } items($kd);
    $denies = @new;
    set($sp, 'deny', ['arr', [@have, @new]]);
}

open my $out, '>:raw', $targetFile or die "cannot write $targetFile\n";
print $out emit($settings, 0), "\n";
close $out;
print "$added $removed $denies\n";
