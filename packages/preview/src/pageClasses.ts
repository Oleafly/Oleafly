/** The look of a page: its shadow and edge, and the dark or tinted page colors a `group/pdf` around it asks for. */
export const PDF_PAGE_WRAP_CLASSES = [
  "relative mx-auto shadow-md bg-white",
  "data-[pdf-rendered=true]:after:pointer-events-none data-[pdf-rendered=true]:after:absolute data-[pdf-rendered=true]:after:inset-0 data-[pdf-rendered=true]:after:z-[1] data-[pdf-rendered=true]:after:border data-[pdf-rendered=true]:after:border-black/5 data-[pdf-rendered=true]:after:content-['']",
  "group-data-[pdf-colors]/pdf:isolate",
  "group-data-[pdf-colors]/pdf:before:pointer-events-none group-data-[pdf-colors]/pdf:before:absolute group-data-[pdf-colors]/pdf:before:inset-0 group-data-[pdf-colors]/pdf:before:z-[1] group-data-[pdf-colors]/pdf:before:bg-pdf-dark-text group-data-[pdf-colors]/pdf:before:content-['']",
  "group-data-[pdf-colors]/pdf:after:pointer-events-none group-data-[pdf-colors]/pdf:after:absolute group-data-[pdf-colors]/pdf:after:inset-0 group-data-[pdf-colors]/pdf:after:z-[1] group-data-[pdf-colors]/pdf:after:bg-pdf-dark-page group-data-[pdf-colors]/pdf:after:content-['']",
  "group-data-[pdf-colors=dark]/pdf:bg-black group-data-[pdf-colors=dark]/pdf:[&_canvas:not(.pdf-figure)]:[filter:invert(1)_hue-rotate(180deg)] group-data-[pdf-colors=dark]/pdf:before:mix-blend-multiply group-data-[pdf-colors=dark]/pdf:after:mix-blend-screen group-data-[pdf-colors=dark]/pdf:after:border group-data-[pdf-colors=dark]/pdf:after:border-white/10 group-data-[pdf-colors=dark]/pdf:data-[pdf-rendered=true]:after:border-white/10",
  "group-data-[pdf-colors=light]/pdf:before:mix-blend-screen group-data-[pdf-colors=light]/pdf:after:mix-blend-multiply",
  "group-data-[pdf-colors=dark]/pdf:[--pdf-mark-blend:screen] group-data-[pdf-colors=dark]/pdf:[--pdf-mark-strength:38%] group-data-[pdf-colors=dark]/pdf:[--pdf-mark-paper:0]",
].join(" ");
