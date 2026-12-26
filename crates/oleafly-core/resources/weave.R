arguments <- commandArgs(trailingOnly = TRUE)
input <- arguments[[1]]
output <- arguments[[2]]
folder <- arguments[[3]]
library(knitr)
knitr::opts_knit$set(base.dir = folder)
knitr::opts_chunk$set(
  fig.path = "figure/",
  cache.path = file.path(folder, "cache/")
)
if (any(grepl("^\\s*\\\\SweaveOpts", readLines(input, warn = FALSE, encoding = "UTF-8")))) {
  converted <- file.path(folder, "converted.Rnw")
  knitr::Sweave2knitr(input, output = converted)
  knitr::opts_knit$set(root.dir = dirname(input))
  input <- converted
}
invisible(knitr::knit(input, output = output, encoding = "UTF-8"))
