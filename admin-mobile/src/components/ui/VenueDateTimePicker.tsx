import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "@/design-system/icons";
import { radius, useTheme } from "@/design-system/theme";
import { addDays, isoToZonedLocal, zonedLocalToIso } from "@/features/bookings/time";
import { AppModal } from "./AppModal";
import { Button } from "./Button";
import { FormField, Input } from "./Input";

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function parseLocal(value: string): { date: string; hour: number; minute: number } {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) {
    return { date: "2026-01-01", hour: 12, minute: 0 };
  }
  return { date: m[1], hour: Number(m[2]), minute: Number(m[3]) };
}

function formatDisplay(value: string): string {
  const { date, hour, minute } = parseLocal(value);
  return `${date}  ${pad(hour)}:${pad(minute)}`;
}

/**
 * Timezone-safe date & time picker operating strictly in the venue timezone.
 * Stores/emits `"YYYY-MM-DDTHH:mm"` wall-clock strings matching `zonedLocalToIso`.
 */
export function VenueDateTimePicker({
  label,
  value,
  onChange,
  timeZone,
}: {
  label: string;
  value: string;
  onChange: (localValue: string) => void;
  timeZone: string;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [textInput, setTextInput] = useState(value.replace("T", " "));
  const [err, setErr] = useState<string | null>(null);

  const openModal = () => {
    const initial = value || isoToZonedLocal(new Date().toISOString(), timeZone);
    setDraft(initial);
    setTextInput(initial.replace("T", " "));
    setErr(null);
    setOpen(true);
  };

  const updateDraft = (next: string) => {
    setDraft(next);
    setTextInput(next.replace("T", " "));
    setErr(null);
  };

  const p = parseLocal(draft);

  const shiftMinutes = (delta: number) => {
    const iso = zonedLocalToIso(draft, timeZone);
    if (!iso) return;
    updateDraft(isoToZonedLocal(new Date(new Date(iso).getTime() + delta * 60_000).toISOString(), timeZone));
  };

  const shiftDay = (days: number) => {
    updateDraft(`${addDays(p.date, days)}T${pad(p.hour)}:${pad(p.minute)}`);
  };

  const setNowOffset = (mins: number) => {
    updateDraft(isoToZonedLocal(new Date(Date.now() + mins * 60_000).toISOString(), timeZone));
  };

  const apply = () => {
    const normalized = textInput.trim().replace(" ", "T");
    if (!zonedLocalToIso(normalized, timeZone)) {
      setErr("Enter YYYY-MM-DD HH:mm (24-hour venue time)");
      return;
    }
    onChange(normalized);
    setOpen(false);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${formatDisplay(value)}`}
        onPress={openModal}
        style={({ pressed }) => [
          styles.trigger,
          {
            backgroundColor: theme.surface,
            borderColor: theme.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Icon name="clock" size={18} color={theme.foregroundMuted} />
        <Text style={[styles.triggerText, { color: theme.foreground }]}>
          {value ? formatDisplay(value) : "Pick date & time"}
        </Text>
        <Text style={[styles.tzHint, { color: theme.foregroundSubtle }]}>{timeZone}</Text>
      </Pressable>

      <AppModal
        visible={open}
        onClose={() => setOpen(false)}
        title={label}
        description={`Venue time (${timeZone})`}
        footer={
          <View style={styles.footer}>
            <Button variant="secondary" label="Cancel" onPress={() => setOpen(false)} />
            <Button icon="check" label="Apply" onPress={apply} />
          </View>
        }
      >
        <View style={styles.quickRow}>
          {[
            { l: "Now", m: 0 },
            { l: "+15m", m: 15 },
            { l: "+30m", m: 30 },
            { l: "+1h", m: 60 },
            { l: "+24h", m: 24 * 60 },
          ].map((q) => (
            <Button
              key={q.l}
              size="sm"
              variant="secondary"
              label={q.l}
              onPress={() => setNowOffset(q.m)}
            />
          ))}
        </View>

        <View style={[styles.stepperCard, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
          <View style={styles.stepperRow}>
            <Button size="icon" variant="secondary" icon="chevronLeft" accessibilityLabel="Previous day" onPress={() => shiftDay(-1)} />
            <Text style={[styles.stepperValue, { color: theme.foreground }]}>{p.date}</Text>
            <Button size="icon" variant="secondary" icon="chevronRight" accessibilityLabel="Next day" onPress={() => shiftDay(1)} />
          </View>
          <View style={styles.stepperRow}>
            <Button size="sm" variant="secondary" label="-15m" onPress={() => shiftMinutes(-15)} />
            <Text style={[styles.timeValue, { color: theme.foreground }]}>
              {pad(p.hour)}:{pad(p.minute)}
            </Text>
            <Button size="sm" variant="secondary" label="+15m" onPress={() => shiftMinutes(15)} />
          </View>
          <View style={styles.stepperRow}>
            <Button size="sm" variant="secondary" label="-1h" onPress={() => shiftMinutes(-60)} />
            <Button size="sm" variant="secondary" label="-1m" onPress={() => shiftMinutes(-1)} />
            <Button size="sm" variant="secondary" label="+1m" onPress={() => shiftMinutes(1)} />
            <Button size="sm" variant="secondary" label="+1h" onPress={() => shiftMinutes(60)} />
          </View>
        </View>

        <FormField label="Direct entry (YYYY-MM-DD HH:mm)" error={err ?? undefined}>
          <Input
            value={textInput}
            onChangeText={(t) => {
              setTextInput(t);
              const norm = t.trim().replace(" ", "T");
              if (zonedLocalToIso(norm, timeZone)) {
                setDraft(norm);
                setErr(null);
              }
            }}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="2026-12-19 14:30"
          />
        </FormField>
      </AppModal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  triggerText: {
    fontSize: 15,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
    flex: 1,
  },
  tzHint: {
    fontSize: 11,
  },
  quickRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  stepperCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  stepperRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  stepperValue: {
    fontSize: 16,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  timeValue: {
    fontSize: 22,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  footer: {
    flexDirection: "row",
    gap: 10,
  },
});
