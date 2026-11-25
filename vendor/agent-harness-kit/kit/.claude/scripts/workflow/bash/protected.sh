# Bash port of guards/ProtectedPaths.ps1: scopes.json protectedPaths, the defaults when it names none. perl reads the
# JSON and prints "<path><TAB><reasons>" for each protected path among its arguments.
#   perl -MJSON::PP -e "$HK_PROTECTED_PERL" <scopes.json> <repo-relative path>...

HK_PROTECTED_PERL='
my ($file, @paths) = @ARGV; local $/; my $rules;
if (open my $h, "<:raw", $file) { my $t = <$h>; $t =~ s/^\xEF\xBB\xBF//; my $c = eval { JSON::PP->new->utf8->decode($t) }; $rules = $c->{protectedPaths} if $c && exists $c->{protectedPaths} }
$rules //= [{ pattern => q{(^|/)\.env[^/]*$}, reason => "a secrets file" }, { pattern => q{(^|/)secrets/}, reason => "a secrets directory" }];
binmode STDOUT, ":utf8";
for my $p (@paths) { my @r = map { $_->{reason} } grep { $_->{pattern} && $p =~ /$_->{pattern}/i } @$rules; print "$p\t", join(", ", @r), "\n" if @r }
'

# Get-ProductPattern: prints the arguments that scopes.json `productPaths` (or the default) calls product.
#   perl -MJSON::PP -e "$HK_PRODUCT_PERL" <scopes.json> <repo-relative path>...
HK_PRODUCT_PERL='
my ($file, @paths) = @ARGV; local $/; my $rx;
if (open my $h, "<:raw", $file) { my $t = <$h>; $t =~ s/^\xEF\xBB\xBF//; my $c = eval { JSON::PP->new->utf8->decode($t) }; $rx = $c->{productPaths} if $c }
$rx = q{^(?!\.agents/|\.claude/|\.codex/|\.git/).+} unless defined $rx && length $rx;
binmode STDOUT, ":utf8";
print "$_\n" for grep { /$rx/i } @paths;
'
