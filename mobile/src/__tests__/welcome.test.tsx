import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import Welcome from "@/app/(auth)/welcome";
import i18n from "@/i18n";
import { useSession } from "@/store/session";

afterEach(async () => {
  await i18n.changeLanguage("en");
  useSession.setState({ language: "en" });
});

describe("Welcome", () => {
  it("switches between English and Pidgin", async () => {
    await render(<Welcome />);
    const pidgin = screen.getByRole("radio", { name: "Pidgin" });
    expect(pidgin.props.accessibilityState).toMatchObject({ selected: false });
    await fireEvent.press(pidgin);
    await waitFor(() => expect(useSession.getState().language).toBe("pcm"));
    expect(screen.getByRole("radio", { name: "Pidgin" }).props.accessibilityState).toMatchObject({ selected: true });
  });
});

// NativeWind swaps a component's internals at runtime ("upgrades" it) when a class added after the first
// render sets CSS variables (e.g. Tailwind shadows), animates, or is a container. In development its warning
// then crashes the app ("Couldn't find a navigation context"). Compile every class-like string in the app with
// the real Tailwind + NativeWind compiler and fail if any of them would cause that.
// Use src/theme/elevation.ts for shadows.
it("uses no classes that make NativeWind upgrade components at runtime", async () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { readdirSync, readFileSync, statSync } = require("fs") as {
    readdirSync: (d: string) => string[];
    readFileSync: (p: string, e: "utf8") => string;
    statSync: (p: string) => { isDirectory: () => boolean };
  };
  const { join } = require("path") as { join: (...p: string[]) => string };
  const postcss = require("postcss") as (plugins: unknown[]) => {
    process: (css: string, o: object) => Promise<{ css: string }>;
  };
  const tailwind = require("tailwindcss") as (cfg: object) => unknown;
  const { cssToReactNativeRuntime } = require("react-native-css-interop/dist/css-to-rn") as {
    cssToReactNativeRuntime: (css: string) => { rules: Record<string, Record<string, unknown>> | Map<string, Record<string, unknown>> };
  };
  const config = require("../../tailwind.config.js") as object;
  /* eslint-enable @typescript-eslint/no-require-imports */

  const tokens = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name !== "__tests__") walk(p);
      } else if (/\.tsx?$/.test(name)) {
        for (const lit of readFileSync(p, "utf8").match(/"[^"\n]*"|`[^`]*`/g) ?? []) {
          for (const t of lit.slice(1, -1).split(/\s+/)) if (/^[a-z][a-z0-9:/._%[\]-]*$/.test(t)) tokens.add(t);
        }
      }
    }
  };
  walk(join(process.cwd(), "src")); // jest runs from mobile/
  expect(tokens.size).toBeGreaterThan(100);

  const { css } = await postcss([tailwind({ ...config, content: [{ raw: [...tokens].join(" ") }] })]).process(
    "@tailwind components;@tailwind utilities;",
    { from: undefined },
  );
  const out = cssToReactNativeRuntime(css).rules;
  const rules = out instanceof Map ? Object.fromEntries(out) : out;
  const upgrading = Object.entries(rules)
    .filter(([, r]) => ["variables", "animation", "container"].some((k) => k in r))
    .map(([name]) => name);
  expect(Object.keys(rules).length).toBeGreaterThan(100); // the compiler really ran
  expect(upgrading).toEqual([]);
});
