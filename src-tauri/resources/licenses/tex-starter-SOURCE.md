# TeX files in the starter pack

`resources/tex-starter/tex-starter.tar.zst` holds 947 files that common LaTeX
and Markdown documents need. Oleafly copies them into the TeX cache before the
first compile, so that compile doesn't have to download them.

The files are unmodified copies from TeX Live 2022, taken from the package
bundle that Tectonic uses. The pack has only some of the files of each package
below. Get complete, unmodified packages, with their documentation, sources and
license texts, from:

- CTAN: `https://ctan.org/pkg/<package>`
- the TeX Live 2022 archive:
  https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2022/tlnet-final/archive/

Many files also state their license in their first lines. The licenses here are
the ones TeX Live lists for each package. Oleafly's maintainers and not the
packages' authors support this pack. Report problems at
https://github.com/Oleafly/Oleafly.

If you cannot reach those addresses, write to the Oleafly maintainers through
the repository and a copy of the complete packages will be provided.

| License | Packages |
|---|---|
| LaTeX Project Public License (LPPL) | a0poster, acmart, adjustbox, ae, algorithmicx, amscls, amsmath, appendix, atbegshi, atveryend, auxhook, babel, babel-english, biblatex, bigintcalc, bitset, blindtext, bookmark, booktabs, caption, cleveref, collectbox, colortbl, csquotes, dejavu, elsarticle, environ, eso-pic, etexcmds, etoolbox, everyshi, extsizes, fancyhdr, fancyvrb, firstaid, float, fontspec, geometry, gettitlestring, graphics, graphics-def, hycolor, hyperref, hyperxmp, hyphen-croatian, hyphen-danish, hyphen-dutch, hyphen-icelandic, hyphen-latin, ieeetran, ifmtarg, ifoddpage, iftex, infwarerr, intcalc, koma-script, kvdefinekeys, kvoptions, kvsetkeys, l3backend, l3kernel, l3packages, latex, latex-fonts, letltxmacro, lineno, lipsum, listings, logreq, ltxcmds, makecell, mathtools, microtype, multirow, mwe, natbib, ncctools, newtx, newunicodechar, oberdiek, parskip, pdfescape, pdflscape, pdfpages, pdftexcmds, psnfss, refcount, rerunfilecheck, revtex, sansmathaccent, setspace, siunitx, soul, standalone, stringenc, tcolorbox, textcase, tikzposter, todonotes, tools, totpages, translations, trimspaces, unicode-data, unicode-math, uniquecounter, upquote, url, varwidth, wrapfig, xcolor, xkeyval, xstring, xurl |
| LPPL or GPL | beamer, pgf, translator |
| GPL | cm-super, dvipdfmx, hyphen-hungarian, hyphen-serbian, jknapltx, symbol, times, units, zapfding |
| GPL 2 | comment |
| GPL 3 | gnu-freefont (with the font exception), pgfplots, preview |
| LGPL | algorithms, hyphen-italian |
| GUST Font License | lm, lm-math, tex-gyre |
| SIL Open Font License | amsfonts, cm-unicode |
| Several, stated in each file | inconsolata (OFL, Apache 2.0, LPPL), libertine (GPL, OFL, LPPL), preprint |
| MIT | dehyph-exptl, enumitem, hyph-utf8, hyphen-spanish, titlesec |
| Creative Commons Attribution 4.0 | llncs |
| Knuth License | bibtex, cm, hyphen-polish |
| X11 License | xetex |
| Public domain | graphics-cfg, hyphen-finnish, placeins, tex-ini-files |
| Other free licenses, stated in each file | cite, dvips, ec, glyphlist, kastrup, rsfs, ulem, and the hyphenation patterns in hyphen-base and the packages hyphen-afrikaans, ancientgreek, armenian, basque, belarusian, bulgarian, catalan, chinese, churchslavonic, coptic, czech, english, esperanto, estonian, ethiopic, french, friulan, galician, georgian, german, greek, indic, indonesian, interlingua, irish, kurmanji, latvian, lithuanian, macedonian, mongolian, norwegian, occitan, piedmontese, portuguese, romanian, romansh, russian, sanskrit, slovak, slovenian, swedish, thai, turkish, turkmen, ukrainian, uppersorbian and welsh |

`tectonic-format-latex.tex` is part of Tectonic (MIT). `pdftex.map` and
`kanjix.map` are font lists that TeX Live generates.
