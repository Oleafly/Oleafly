import type { TypstFieldKind, TypstFormDefinition } from "/packages/editor/src/typst-forms.ts";
import type { VisualPorts } from "/packages/editor/src/visual/types.ts";

const field = (arg: string | number, label: string, kind: TypstFieldKind, help: string | null = null) => ({
  arg: typeof arg === "string" ? { named: arg } : { positional: arg },
  label,
  help,
  placeholder: null,
  required: false,
  kind,
});

export const FIELDS_FORM: TypstFormDefinition = {
  id: "pkg:@local/site-report:1.0.0#inspection",
  function: "inspection",
  binding: { kind: "package", spec: "@local/site-report:1.0.0" },
  label: "Inspection",
  summary: { named: "area" },
  fields: [
    field("area", "Area", { type: "text", multiline: false, default: null }),
    field("result", "Result", {
      type: "choice",
      options: [
        { value: "pass", label: "Pass" },
        { value: "fail", label: "Action required" },
      ],
      default: null,
    }),
    field("risk", "Risk", { type: "scale", min: 1, max: 6, step: null, default: null }),
    field("urgent", "Urgent", { type: "toggle", default: false }),
    field("cover", "Main photo", { type: "image", multiple: false, caption: false, minItems: null, maxItems: null }),
    field(
      "photos",
      "Photos",
      { type: "image", multiple: true, caption: true, minItems: 1, maxItems: 6 },
      "Drag a photo to change its place.",
    ),
    field(0, "Observation", { type: "content" }),
  ],
};

export const FIELDS_DOCUMENT = `#import "@local/site-report:1.0.0": inspection

= Driveway

#inspection(
  area: "Driveway",
  result: "pass",
  risk: 2,
  urgent: true,
  cover: image("/photos/driveway.jpg", alt: "The driveway from the street"),
  photos: (
    (image: image("/photos/gate.jpg"), caption: [Entry gate, from the street]),
    (image: image("/photos/fence.jpg", width: 60%), caption: none),
    (image: image("/photos/lights.jpg"), caption: none),
  ),
)[
  No obstructions were seen along the driveway.
]

= Pool area

#inspection(area: "Pool area", result: "fail", risk: 5)[The pool gate does not latch.]

= Photos the form leaves alone

#inspection(area: "Roof", photos: roof-photos)[These photos are computed in the source.]
`;

const SAMPLES: Record<string, string> = { driveway: "#7d94a8", gate: "#8fa37f", fence: "#b29a78", lights: "#9787ab" };
const images = new Map<string, string>();

function sample(name: string, color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="${color}"/><path d="M0 300l130-150 80 90 60-60 130 120z" fill="#0003"/><circle cx="310" cy="80" r="32" fill="#fff8"/><text x="200" y="60" font-family="system-ui" font-size="40" text-anchor="middle" fill="#fff">${name}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

for (const [name, color] of Object.entries(SAMPLES)) images.set(`/photos/${name}.jpg`, sample(name, color));

function pickImages({ limit }: { readonly limit: number | null }): Promise<readonly string[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = limit !== 1;
    input.addEventListener("cancel", () => resolve([]));
    input.addEventListener("change", () => {
      resolve(
        Array.from(input.files ?? [], (file) => {
          const path = `/photos/${file.name}`;
          images.set(path, URL.createObjectURL(file));
          return path;
        }),
      );
    });
    input.click();
  });
}

export const harnessImages: Pick<VisualPorts, "resolveImage" | "pickImages"> = {
  resolveImage: async (path) => {
    const url = images.get(path);
    return url ? { url, kind: "raster" } : null;
  },
  pickImages,
};
