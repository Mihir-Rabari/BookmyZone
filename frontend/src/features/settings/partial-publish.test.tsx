import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import { renderWithMock, sessionMock } from "../resource-kit/test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/settings",
  useSearchParams: () => new URLSearchParams(),
}));

import { SettingsScreen } from "./SettingsScreen";

const PARTIAL =
  "Only part of the settings was published. Published: show-up grace. Not published: cancellation fee. The connection failed, so cancellation fee may or may not have been saved. Reload the latest version and publish the remaining changes again.";

describe("Settings partial publish", () => {
  it("still shows which kinds were published after the network error reloads the form", async () => {
    const user = userEvent.setup();
    renderWithMock(<SettingsScreen />, (real) => ({
      ...real,
      config: {
        ...real.config,
        // The first kind goes live (version bumps, so the editor remounts), then the connection drops.
        publish: async (...args: Parameters<typeof real.config.publish>) => {
          await real.config.publish(...args);
          throw new ApiError({ status: 0, code: "CONFIG_PARTIAL_PUBLISH", message: PARTIAL, details: { published: ["showup"], notPublished: ["cancellation"], cause: "NETWORK_ERROR" } });
        },
      },
    }));
    const grace = await screen.findByLabelText(/Show-up grace/);
    await user.clear(grace);
    await user.type(grace, "20");
    await user.click(screen.getByRole("button", { name: "Preview impact" }));
    await screen.findByTestId("impact-preview");
    await user.click(await screen.findByRole("combobox", { name: /How should affected bookings/ }));
    await user.click(await screen.findByRole("option", { name: /Keep affected bookings/ }));
    const publishBtn = screen.getByRole("button", { name: /Publish version 2/ });
    await waitFor(() => expect(publishBtn).toBeEnabled());
    await user.click(publishBtn);

    // The editor remounts at the new version; the message must survive that.
    expect(await screen.findByTestId("partial-publish")).toHaveTextContent(PARTIAL);
    await waitFor(() => expect(screen.getByRole("button", { name: "Publish version 3" })).toBeInTheDocument());
    expect(screen.getByTestId("partial-publish")).toHaveTextContent("Published: show-up grace");
  });
});
