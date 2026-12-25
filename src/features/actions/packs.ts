import { type Action, parseAction } from "@oleafly/actions";
import { i18n } from "@/i18n";
import starters from "./starter-packs.json" with { type: "json" };

/**
 * Starter actions, in the format of any action file. Each one runs a program
 * people know from their other editor. What Oleafly runs on every compile
 * itself, such as Biber, stays out.
 */
export const PACKS = ["build", "check", "share"] as const;
export type PackId = (typeof PACKS)[number];

const GROUP_PREFIX = "pack:";
const ID_PREFIX = "pack.";

export const packGroup = (pack: PackId): string => GROUP_PREFIX + pack;
export const packOf = (group: string): PackId | null => PACKS.find((pack) => packGroup(pack) === group) ?? null;

/** The keys come from the file above, so they are looked up by name. */
const texts = i18n as unknown as { t: (key: string) => string };
const text = (key: string): string => texts.t(`automation:packs.${key}`);

export const packName = (pack: PackId): string => text(`${pack}.name`);

/** Named in the language the app shows now. */
export function packActions(): Action[] {
  return PACKS.flatMap((pack) =>
    starters[pack].flatMap((starter): Action[] => {
      const asked: readonly string[] = ("ask" in starter && starter.ask) || [];
      const labels = Object.fromEntries(asked.map((label, index) => [String(index + 1), text(`questions.${label}`)]));
      const action = parseAction({ ...starter, id: ID_PREFIX + starter.id, name: text(`actions.${starter.id}`), labels });
      return action ? [{ ...action, group: packGroup(pack) }] : [];
    }),
  );
}
