sub oleafly_indexer {
    my ($program) = split(q/ /, $makeindex // q/makeindex/);
    return (defined $program && $program ne q//) ? $program : q/makeindex/;
}

sub oleafly_mi {
    my ($path, $style, $log, $out, $in) = @_;
    my $base = basename($path);
    local $ENV{openin_any} = q/r/;
    pushd(dirname($path));
    my $sheet = $style // qq/$base.ist/;
    my @order = ();
    if (!defined $style && open(my $aux, q/</, qq/$base.aux/)) {
        for (<$aux>) {
            @order = (q/-l/) if /\\\@glsorder\{letter\}/;
            $sheet = basename($1) if /\\\@istfilename\{([^}]+\.ist)\}/;
        }
        close($aux);
    }
    my $code = 0;
    if (defined $style || -e $sheet) {
        my @command = (oleafly_indexer(), @order, q/-s/, $sheet, q/-t/, qq/$base.$log/, q/-o/, qq/$base.$out/, qq/$base.$in/);
        print qq/Running '@command'\n/;
        $code = system(@command);
    } elsif (open(my $empty, q/>/, qq/$base.$out/)) {
        close($empty);
    }
    popd();
    return $code;
}

add_cus_dep(q/glo/, q/gls/, 0, q/oleafly_glo/);
sub oleafly_glo { oleafly_mi($_[0], undef, q/glg/, q/gls/, q/glo/) }

add_cus_dep(q/acn/, q/acr/, 0, q/oleafly_acn/);
sub oleafly_acn { oleafly_mi($_[0], undef, q/alg/, q/acr/, q/acn/) }

add_cus_dep(q/nlo/, q/nls/, 0, q/oleafly_nlo/);
sub oleafly_nlo {
    my $glossary = 0;
    if (open(my $list, q/</, qq/$_[0].nlo/)) {
        $glossary = grep { /^\\glossaryentry/ } <$list>;
        close($list);
    }
    oleafly_mi($_[0], $glossary ? undef : q/nomencl.ist/, q/nlg/, q/nls/, q/nlo/)
}

add_cus_dep(q/slo/, q/sls/, 0, q/oleafly_slo/);
sub oleafly_slo { oleafly_mi($_[0], undef, q/slg/, q/sls/, q/slo/) }

push @generated_exts, q/glstex/, q/glg/;
add_cus_dep(q/aux/, q/glstex/, 0, q/oleafly_bib2gls/);
sub oleafly_bib2gls {
    my ($base, $dir) = fileparse($_[0]);
    my $resources = 0;
    if (open(my $aux, q/</, qq/$_[0].aux/)) {
        $resources = grep { /\\glsxtr\@resource\{/ } <$aux>;
        close($aux);
    }
    if (!$resources) {
        if (open(my $empty, q/>/, qq/$_[0].glstex/)) {
            close($empty);
        }
        return 0;
    }
    local $ENV{openin_any} = q/r/;
    unlink(qq/$_[0].glg/);
    my $code = oleafly_run_bib2gls(q/--log-encoding/, q/UTF-8/, q/--dir/, $dir, $base);
    my %read = ();
    if (!-e qq/$_[0].glg/ && grep { $code >> 8 == $_ } 1, 3) {
        $code = oleafly_bib2gls_in_temp($dir, $base, \%read) // $code;
    }
    if ($code == 0 && defined &rdb_ensure_file && open(my $log, q/</, qq/$_[0].glg/)) {
        while (<$log>) {
            $read{$1} = 1 if /^Reading\s+(.+\.(?:bib|aux))\s*$/;
        }
        close($log);
        rdb_ensure_file($rule, $_) for sort keys %read;
    }
    return $code;
}

sub oleafly_run_bib2gls {
    my @command = (q/bib2gls/, q/--tex-encoding/, q/UTF-8/, q/--group/, @_);
    print qq/Running '@command'\n/;
    return system(@command);
}

sub oleafly_bib2gls_in_temp {
    my ($dir, $base, $read) = @_;
    my ($parent) = grep { !m{(?:^|[/\\])\.} } File::Spec->tmpdir, q{/tmp};
    my $temp = eval { require File::Temp; File::Temp->newdir(q/oleafly.XXXXXX/, DIR => $parent) } // return;
    (my $work = qq{$temp/}) =~ tr{\\}{/};
    open(my $aux, q/>:raw/, qq/$work$base.aux/) or return;
    print $aux oleafly_merged_aux($dir, qq/$base.aux/, $read);
    close($aux);
    copy($_, $work) for (qq/$dir$base.log/, oleafly_files($dir, q/bib/));
    print qq/Older versions of bib2gls can't work in a folder whose name starts with a dot. Trying again in a temporary folder.\n/;
    local $ENV{TEXMFOUTPUT} = $work;
    my $code = oleafly_run_bib2gls(q/--dir/, $work, $base);
    copy($_, $dir) for oleafly_files($work, q/glstex/);
    my $shown = join(q{[/\\\\]}, map { quotemeta } split(q{/}, $work), q//);
    if (open(my $in, q/<:raw/, qq/$work$base.glg/) && open(my $out, q/>:raw/, qq/$dir$base.glg/)) {
        print $out map { s/$shown/$dir/gr } <$in>;
    }
    return $code;
}

sub oleafly_merged_aux {
    my ($dir, $name, $read) = @_;
    return if $read->{$dir . $name} || !open(my $in, q/<:raw/, $dir . $name);
    $read->{$dir . $name} = 1;
    return map { /^\\\@input\{"?(.+?\.aux)"?\}/ ? oleafly_merged_aux($dir, $1, $read) : $_ } <$in>;
}

sub oleafly_files {
    my ($dir, $extension) = @_;
    opendir(my $list, $dir) or return;
    return map { $dir . $_ } grep { /\.$extension$/ } readdir($list);
}

if (defined $ENV{OLEAFLY_DOCUMENT_FOLDER} && defined &path_fudge) {
    my $folder = $ENV{OLEAFLY_DOCUMENT_FOLDER};
    $biber = qq/biber --input-directory "$folder" %O %S/;
    my $fudge = \&path_fudge;
    no warnings q/redefine/;
    *path_fudge = sub {
        $fudge->(@_);
        my @folders = map { File::Spec->abs2rel($_, $aux_dir) } ($folder, q/./);
        $ENV{$_} = join($search_path_separator, @folders, $ENV{$_}) for @_;
    };
}
