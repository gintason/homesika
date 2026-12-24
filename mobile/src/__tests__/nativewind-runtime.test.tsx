/* eslint-disable @typescript-eslint/no-require-imports */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useState } from "react";

import Welcome from "@/app/(auth)/welcome";
import { Button, type ButtonVariant } from "@/components";
import { useSession } from "@/store/session";

// Runs the app's REAL compiled NativeWind styles (Tailwind config + global.css). If a component gains a class
// after its first render that sets CSS variables, animates or is a container, NativeWind "upgrades" it and its
// development warning crashes the app ("Couldn't find a navigation context"); here it would log or blow up.
const postcss = require("postcss") as (p: unknown[]) => { process: (css: string, o: object) => Promise<{ css: string }> };
const tailwind = require("tailwindcss") as (cfg: object) => unknown;
const { readFileSync } = require("fs") as { readFileSync: (p: string, e: "utf8") => string };
const { registerCSS, setupAllComponents } = require("react-native-css-interop/dist/test") as {
  registerCSS: (css: string) => void;
  setupAllComponents: () => void;
};
const config = require("../../tailwind.config.js") as object;

let log: jest.SpyInstance;
beforeAll(async () => {
  const { css } = await postcss([tailwind(config)]).process(readFileSync("global.css", "utf8"), { from: undefined });
  setupAllComponents();
  registerCSS(css);
});
beforeEach(() => {
  log = jest.spyOn(console, "log");
});
afterEach(() => log.mockRestore());
const upgradeWarnings = () => log.mock.calls.filter((c) => String(c[0]).includes("upgrade warning"));

it("applies the compiled styles (the harness is live)", async () => {
  await render(<Button title="Pay" onPress={() => {}} />);
  expect(screen.getByRole("button", { name: "Pay" })).toHaveStyle({ backgroundColor: expect.any(String), borderRadius: 14 });
});

it("lets a Button change variant, disabled and loading without upgrading", async () => {
  let set: { v: (x: ButtonVariant) => void; d: (x: boolean) => void; l: (x: boolean) => void } | undefined;
  function Harness() {
    const [v, setV] = useState<ButtonVariant>("ghost");
    const [d, setD] = useState(false);
    const [l, setL] = useState(false);
    set = { v: setV, d: setD, l: setL };
    return <Button title="X" variant={v} disabled={d} loading={l} onPress={() => {}} />;
  }
  await render(<Harness />);
  for (const v of ["primary", "secondary", "destructive", "ghost", "primary"] as const) await act(() => set!.v(v));
  await act(() => set!.d(true));
  await act(() => set!.d(false));
  await act(() => set!.l(true));
  await act(() => set!.l(false));
  expect(upgradeWarnings()).toEqual([]);
});

it("switches the welcome language without upgrading", async () => {
  await render(<Welcome />);
  await fireEvent.press(screen.getByRole("radio", { name: "Pidgin" }));
  await waitFor(() => expect(useSession.getState().language).toBe("pcm"));
  await fireEvent.press(screen.getByRole("radio", { name: "English" }));
  await waitFor(() => expect(useSession.getState().language).toBe("en"));
  expect(upgradeWarnings()).toEqual([]);
});
