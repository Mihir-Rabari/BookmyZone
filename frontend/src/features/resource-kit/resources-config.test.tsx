import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import { renderWithMock, sessionMock } from "./test-harness";

vi.mock("@/lib/auth/session", () => sessionMock());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/x",
  useSearchParams: () => new URLSearchParams(),
}));

import { AccessoriesScreen } from "../accessories/AccessoriesScreen";
import { PricingScreen } from "../pricing/PricingScreen";
import { SettingsScreen } from "../settings/SettingsScreen";
import { StationsScreen } from "../stations/StationsScreen";
import { StationTypesScreen } from "../station-types/StationTypesScreen";
import { WorkingHoursScreen } from "../working-hours/WorkingHoursScreen";

describe("Stations", () => {
  it("lists stations with their type and offers edit and archive", async () => {
    renderWithMock(<StationsScreen />);
    const table = await screen.findByRole("table", { name: "Station list" });
    expect(within(table).getByText("Console 1")).toBeInTheDocument();
    expect(within(table).getAllByText("Console lounge").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Archive Console 1" })).toBeInTheDocument();
  });

  it("blocks archiving a station that has live bookings and shows why", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<StationsScreen />);
    const archive = vi.spyOn(real.resources, "archive");
    await user.click(await screen.findByRole("button", { name: "Archive Console 1" }));
    expect(await screen.findByText("This cannot be archived yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archive station" })).toBeDisabled();
    expect(archive).not.toHaveBeenCalled();
  });

  it("archives a station with no bookings through the API with expectedVersion", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<StationsScreen />);
    const archive = vi.spyOn(real.resources, "archive");
    await user.click(await screen.findByRole("button", { name: "Archive Console 3" }));
    const confirm = await screen.findByRole("button", { name: "Archive station" });
    await waitFor(() => expect(confirm).toBeEnabled());
    await user.click(confirm);
    await waitFor(() => expect(archive).toHaveBeenCalledTimes(1));
    expect(archive.mock.calls[0][3]).toMatchObject({ expectedVersion: 1 });
    expect(archive.mock.calls[0][3].idempotencyKey).toBeTruthy();
  });

  it("validates the create form before calling the API", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<StationsScreen />);
    const create = vi.spyOn(real.resources, "create");
    await user.click(await screen.findByRole("button", { name: /New station/ }));
    await user.click(await screen.findByRole("button", { name: "Create station" }));
    expect(await screen.findByText("Name is required")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  // Found against the real backend: the checkbox started unchecked and its false overrode the create default,
  // so every new station was saved offline (active: false) and could not be booked.
  it("starts the create form with Online and bookable checked and sends it", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<StationsScreen />);
    const create = vi.spyOn(real.resources, "create");
    await user.click(await screen.findByRole("button", { name: /New station/ }));
    expect(await screen.findByRole("checkbox", { name: "Online and bookable" })).toBeChecked();
    await user.type(screen.getByLabelText(/^Name/), "PC 9");
    await user.type(screen.getByLabelText(/Player capacity/), "2");
    await user.click(screen.getByRole("combobox", { name: /Station type/ }));
    await user.click((await screen.findAllByRole("option"))[0]);
    await user.type(screen.getByLabelText(/Price per hour/), "100");
    await user.click(screen.getByRole("button", { name: "Create station" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][2]).toMatchObject({ name: "PC 9", online: true });
  });

  it("shows an error state with retry when the list fails", async () => {
    renderWithMock(<StationsScreen />, (api) => ({
      ...api,
      resources: { ...api.resources, list: vi.fn().mockRejectedValue(new ApiError({ status: 503, code: "DEPENDENCY_UNAVAILABLE", message: "down" })) },
    }));
    expect(await screen.findByRole("button", { name: /Try again/ })).toBeInTheDocument();
  });

  it("shows an empty state when nothing matches", async () => {
    renderWithMock(<StationsScreen />, (api) => ({
      ...api,
      resources: { ...api.resources, list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) },
    }));
    expect(await screen.findByText("No stations yet")).toBeInTheDocument();
  });
});

describe("Station types", () => {
  it("prevents archiving a type that active stations use", async () => {
    const user = userEvent.setup();
    renderWithMock(<StationTypesScreen />);
    await user.click(await screen.findByRole("button", { name: "Archive Gaming PC" }));
    expect(await screen.findByText(/active stations use this type/)).toBeInTheDocument();
  });
});

describe("Accessories", () => {
  it("rejects reducing stock below what upcoming bookings allocate", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<AccessoriesScreen />, (api) => ({
      ...api,
      bookings: {
        ...api.bookings,
        list: vi.fn().mockImplementation(async (...a: Parameters<typeof api.bookings.list>) => {
          const page = await api.bookings.list(...a);
          const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
          const later = new Date(Date.now() + 86_400_000 + 3_600_000).toISOString();
          return { ...page, items: [1, 2, 3].map((n) => ({ ...page.items[0], id: `x${n}`, accessoryId: "acc-1", state: "confirmed" as const, currentStartAt: tomorrow, currentEndAt: later })) };
        }),
      },
    }));
    const update = vi.spyOn(real.resources, "update");
    await user.click(await screen.findByRole("button", { name: "Edit Extra controller" }));
    const stock = await screen.findByLabelText(/Total stock/);
    await user.clear(stock);
    await user.type(stock, "2");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/3 are allocated to upcoming bookings/)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });
});

describe("Pricing", () => {
  it("requires a preview, then publishes with expectedVersion", async () => {
    const user = userEvent.setup();
    const { real } = renderWithMock(<PricingScreen />);
    const publish = vi.spyOn(real.config, "publish");
    await user.click(await screen.findByRole("button", { name: /Add duration tariff/ }));
    await user.type(screen.getByLabelText("Duration 1 (minutes)"), "120");
    await user.type(screen.getByLabelText("Total price 1"), "100");
    const publishBtn = screen.getByRole("button", { name: /Publish version 2/ });
    expect(publishBtn).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Preview impact" }));
    await screen.findByTestId("impact-preview");
    const pick = await screen.findByRole("combobox", { name: /How should affected bookings/ });
    await user.click(pick);
    await user.click(await screen.findByRole("option", { name: /Keep affected bookings/ }));
    await waitFor(() => expect(publishBtn).toBeEnabled());
    await user.click(publishBtn);
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(publish.mock.calls[0][3].expectedVersion).toBe(1);
    expect(publish.mock.calls[0][2].values).toMatchObject({ durationTariffs: [{ minutes: 120, priceMinor: 10000 }] });
    expect(publish.mock.calls[0][2].resolution).toBe("keep-existing");
  });

  it("blocks publishing a monotonic violation and explains it", async () => {
    const user = userEvent.setup();
    renderWithMock(<PricingScreen />);
    await user.click(await screen.findByRole("button", { name: /Add duration tariff/ }));
    await user.type(screen.getByLabelText("Duration 1 (minutes)"), "60");
    await user.type(screen.getByLabelText("Total price 1"), "200");
    await user.click(screen.getByRole("button", { name: /Add duration tariff/ }));
    await user.type(screen.getByLabelText("Duration 2 (minutes)"), "120");
    await user.type(screen.getByLabelText("Total price 2"), "100");
    expect(await screen.findByText(/cannot cost less than 60 minutes/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview impact" })).toBeDisabled();
  });

  it("explains a version conflict and loads the latest on request", async () => {
    const user = userEvent.setup();
    renderWithMock(<PricingScreen />, (api) => ({
      ...api,
      config: { ...api.config, publish: vi.fn().mockRejectedValue(new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "changed" })) },
    }));
    await user.click(await screen.findByRole("button", { name: /Add duration tariff/ }));
    await user.type(screen.getByLabelText("Duration 1 (minutes)"), "120");
    await user.type(screen.getByLabelText("Total price 1"), "100");
    await user.click(screen.getByRole("button", { name: "Preview impact" }));
    await screen.findByTestId("impact-preview");
    await user.click(await screen.findByRole("combobox", { name: /How should affected bookings/ }));
    await user.click(await screen.findByRole("option", { name: /Keep affected bookings/ }));
    await user.click(screen.getByRole("button", { name: /Publish version 2/ }));
    const conflict = await screen.findByTestId("version-conflict");
    expect(within(conflict).getByText(/Someone else published version/)).toBeInTheDocument();
  });
});

describe("Working hours", () => {
  it("shows per day hours, flags overnight and blocks invalid closures", async () => {
    const user = userEvent.setup();
    renderWithMock(<WorkingHoursScreen />);
    const closes = await screen.findByLabelText("Monday window 1 closes");
    expect(closes).toHaveValue("23:00");
    await user.clear(closes);
    await user.type(closes, "02:00");
    expect(await screen.findByText("Closes next day")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add monday window" }));
    expect(screen.getByLabelText("Monday window 2 opens")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Add closure/ }));
    expect(screen.getByLabelText("Closure 1 reason")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview impact" })).toBeDisabled();
  });
});

describe("Settings", () => {
  it("allows zero grace, shows job and backup status and MFA state", async () => {
    const user = userEvent.setup();
    renderWithMock(<SettingsScreen />);
    const grace = await screen.findByLabelText(/Show-up grace/);
    expect(grace).toHaveValue("10");
    await user.clear(grace);
    await user.type(grace, "0");
    expect(screen.queryByText(/Enter whole minutes from 0/)).toBeNull();
    expect(await screen.findByText("hold-expiry")).toBeInTheDocument();
    expect(screen.getByText(/Last backup/)).toBeInTheDocument();
    expect(screen.getByText("Authenticator app is on")).toBeInTheDocument();
    expect(screen.getByLabelText(/Backup retention/)).toHaveValue("30");
    await user.clear(grace);
    await user.type(grace, "-5");
    expect(await screen.findByText(/Enter whole minutes from 0/)).toBeInTheDocument();
  });

  it("resets an administrator password with a reason and shows the temporary password once (U-13)", async () => {
    const user = userEvent.setup();
    renderWithMock(<SettingsScreen />);
    await screen.findByLabelText(/Show-up grace/);
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    expect(await screen.findByText(/Enter the administrator's user id/)).toBeInTheDocument();
    expect(screen.getByText("Enter a reason for the audit log")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Administrator user id/), "00000000-0000-4000-8000-0000000000a2");
    await user.type(screen.getByLabelText(/^Reason/), "Forgot password");
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    expect(await screen.findByTestId("temporary-password")).toHaveTextContent("Temp-Pass-4821-xK");
    expect(screen.getByTestId("temp-password-warning")).toHaveTextContent(/must choose their own password/);
    expect(screen.getByTestId("temp-password-expiry")).toHaveTextContent(/Valid until/);
    expect(screen.getByRole("button", { name: "Copy password" })).toBeInTheDocument();
  });

  it("has no staff, hold limit or hourly surcharge controls", async () => {
    renderWithMock(<SettingsScreen />);
    await screen.findByLabelText(/Show-up grace/);
    expect(screen.queryByText(/staff|active hold|surcharge/i)).toBeNull();
  });

  it("shows only the field for the chosen cancellation fee type", async () => {
    renderWithMock(<SettingsScreen />);
    expect(await screen.findByLabelText(/Fee percentage/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Fixed fee amount/)).toBeNull();
  });
});
