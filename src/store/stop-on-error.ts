import { createProjectChoices } from "@/lib/project-choices";

export const useStopOnErrorStore = createProjectChoices(
  "oleafly:compile:stop-on-first-error:projects",
  (value): value is boolean => typeof value === "boolean",
);
