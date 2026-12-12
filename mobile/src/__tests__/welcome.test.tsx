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
    render(<Welcome />);
    const pidgin = screen.getByRole("radio", { name: "Pidgin" });
    expect(pidgin.props.accessibilityState).toMatchObject({ selected: false });
    fireEvent.press(pidgin);
    await waitFor(() => expect(useSession.getState().language).toBe("pcm"));
    expect(screen.getByRole("radio", { name: "Pidgin" }).props.accessibilityState).toMatchObject({ selected: true });
  });
});

// Tailwind shadow/ring classes are built on CSS variables; when a class change adds one, NativeWind swaps
// the component at runtime and crashed the app in development. Use src/theme/elevation.ts instead.
it("uses no Tailwind shadow or ring classes", () => {
  // The app's tsconfig has no Node types, so type the few fs/path calls this check needs.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { readdirSync, readFileSync, statSync } = require("fs") as {
    readdirSync: (d: string) => string[];
    readFileSync: (p: string, e: "utf8") => string;
    statSync: (p: string) => { isDirectory: () => boolean };
  };
  const { join } = require("path") as { join: (...p: string[]) => string };
  /* eslint-enable @typescript-eslint/no-require-imports */
  const root = join(process.cwd(), "src"); // jest runs from mobile/
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name !== "__tests__") walk(p);
      } else if (/\.tsx?$/.test(name) && /className=[^\n]*\b(shadow|ring)-/.test(readFileSync(p, "utf8"))) offenders.push(p);
    }
  };
  walk(root);
  expect(offenders).toEqual([]);
});
