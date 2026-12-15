import { Badge, type TagColor, tagStyle } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const LANGUAGE_COLORS: Readonly<Record<string, TagColor>> = {
  latex: "blue",
  typst: "orange",
  markdown: "green",
  quarto: "violet",
  calepin: "cyan",
  bibtex: "pink",
  r: "red",
  python: "yellow",
};

export function languageTagColor(language: string): TagColor {
  return LANGUAGE_COLORS[language.trim().toLowerCase()] ?? "white";
}

export function LanguageTag({ language, label, className }: Readonly<{ language: string; label?: string; className?: string }>) {
  return (
    <Badge variant="tag" size="sm" style={tagStyle(languageTagColor(language))} className={cn("font-medium", className)}>
      {label ?? language}
    </Badge>
  );
}
