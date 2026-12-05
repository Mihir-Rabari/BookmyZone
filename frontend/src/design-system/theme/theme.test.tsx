import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, THEME_STORAGE_KEY } from "./theme-provider";
import { ThemeToggle } from "./theme-toggle";

function mockSystem(dark: boolean) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: q.includes("dark") ? dark : !dark,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
  document.documentElement.removeAttribute("style");
  mockSystem(false);
});

const setup = () =>
  render(
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>,
  );

describe("ThemeToggle", () => {
  it("switches to dark, sets the root class and persists the preference", async () => {
    setup();
    await userEvent.click(screen.getByRole("radio", { name: "Dark theme" }));
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(screen.getByRole("radio", { name: "Dark theme" })).toBeChecked();
  });

  it("switches back to light", async () => {
    setup();
    await userEvent.click(screen.getByRole("radio", { name: "Dark theme" }));
    await userEvent.click(screen.getByRole("radio", { name: "Light theme" }));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("restores a persisted preference on mount", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    await act(async () => {
      setup();
    });
    expect(screen.getByRole("radio", { name: "Dark theme" })).toBeChecked();
    expect(document.documentElement).toHaveClass("dark");
  });

  it("follows the system preference when set to system", async () => {
    mockSystem(true);
    await act(async () => {
      setup();
    });
    expect(screen.getByRole("radio", { name: "System theme" })).toBeChecked();
    expect(document.documentElement).toHaveClass("dark");
  });
});
