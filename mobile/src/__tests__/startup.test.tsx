import { act, render } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";

import RootLayout, { BOOT_TIMEOUT_MS } from "@/app/_layout";
import { useSession } from "@/store/session";

jest.mock("../../global.css", () => ({}));
jest.mock("expo-splash-screen", () => ({ preventAutoHideAsync: jest.fn(async () => {}), hideAsync: jest.fn(async () => {}) }));
const fonts: { result: [boolean, Error | null] } = { result: [true, null] };
jest.mock("@expo-google-fonts/montserrat", () => ({
  useFonts: () => fonts.result,
  Montserrat_600SemiBold: 1,
  Montserrat_700Bold: 2,
}));
jest.mock("@/hooks/useAppLock", () => ({ useAppLock: () => {} }));

beforeEach(() => {
  jest.useFakeTimers();
  (SplashScreen.hideAsync as jest.Mock).mockClear();
  fonts.result = [true, null];
});
afterEach(() => jest.useRealTimers());

describe("startup never hangs on the splash screen", () => {
  it("starts signed out if reading saved state stalls", async () => {
    useSession.setState({ status: "booting", hydrate: () => new Promise<void>(() => {}) });
    await render(<RootLayout />);
    expect(SplashScreen.hideAsync).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(BOOT_TIMEOUT_MS);
    });
    expect(useSession.getState().status).toBe("signedOut");
    expect(SplashScreen.hideAsync).toHaveBeenCalled();
  });

  it("falls back to system fonts if the fonts fail to load", async () => {
    fonts.result = [false, new Error("font download failed")];
    useSession.setState({ status: "booting", hydrate: async () => useSession.setState({ status: "signedOut" }) });
    await render(<RootLayout />);
    await act(async () => {});
    expect(SplashScreen.hideAsync).toHaveBeenCalled();
  });

  it("keeps the splash screen while fonts are still loading", async () => {
    fonts.result = [false, null];
    useSession.setState({ status: "booting", hydrate: async () => useSession.setState({ status: "signedOut" }) });
    await render(<RootLayout />);
    await act(async () => {});
    expect(SplashScreen.hideAsync).not.toHaveBeenCalled();
  });
});
