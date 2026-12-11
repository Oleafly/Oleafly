import { fireEvent, screen } from "@testing-library/react";

export async function slideTo(value: string): Promise<HTMLElement> {
  const slider = await screen.findByRole("slider", { name: "Effort" });
  const stops = [...document.querySelectorAll("[data-level-stop]")].map((stop) => stop.getAttribute("data-level-stop"));
  fireEvent.change(slider, { target: { value: String(stops.indexOf(value)) } });
  return slider;
}
