import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "@/design-system/icons";
import { radius, useTheme } from "@/design-system/theme";
import { AppModal } from "./AppModal";

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
  disabled?: boolean;
}

export function SelectModal({
  title,
  value,
  placeholder = "Choose an option",
  options,
  onValueChange,
  disabled = false,
}: {
  title: string;
  value: string;
  placeholder?: string;
  options: SelectOption[];
  onValueChange: (value: string) => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}: ${selected?.label ?? placeholder}`}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.trigger,
          {
            backgroundColor: disabled ? theme.surfaceMuted : theme.surface,
            borderColor: theme.border,
            opacity: disabled ? 0.55 : pressed ? 0.85 : 1,
          },
        ]}
      >
        <Text
          style={[
            styles.triggerText,
            { color: selected ? theme.foreground : theme.foregroundSubtle },
          ]}
          numberOfLines={1}
        >
          {selected?.label ?? placeholder}
        </Text>
        <Icon name="chevronDown" size={18} color={theme.foregroundMuted} />
      </Pressable>

      <AppModal visible={open} onClose={() => setOpen(false)} title={title}>
        {options.length === 0 ? (
          <Text style={[styles.empty, { color: theme.foregroundMuted }]}>No options available.</Text>
        ) : (
          <View style={styles.list}>
            {options.map((o) => {
              const active = o.value === value;
              return (
                <Pressable
                  key={o.value}
                  accessibilityRole="button"
                  disabled={o.disabled}
                  onPress={() => {
                    onValueChange(o.value);
                    setOpen(false);
                  }}
                  style={({ pressed }) => [
                    styles.item,
                    {
                      backgroundColor: active ? theme.primarySubtle : theme.surfaceMuted,
                      borderColor: active ? theme.primary : theme.border,
                      opacity: o.disabled ? 0.45 : pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <View style={styles.itemText}>
                    <Text style={[styles.itemLabel, { color: active ? theme.primaryText : theme.foreground }]}>
                      {o.label}
                    </Text>
                    {o.hint ? (
                      <Text style={[styles.itemHint, { color: theme.foregroundSubtle }]}>{o.hint}</Text>
                    ) : null}
                  </View>
                  {active ? <Icon name="check" size={18} color={theme.primaryText} /> : null}
                </Pressable>
              );
            })}
          </View>
        )}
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
    justifyContent: "space-between",
    gap: 8,
  },
  triggerText: {
    fontSize: 15,
    flex: 1,
  },
  list: {
    gap: 8,
  },
  item: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  itemText: {
    flex: 1,
    gap: 2,
  },
  itemLabel: {
    fontSize: 15,
    fontWeight: "600",
  },
  itemHint: {
    fontSize: 12,
  },
  empty: {
    fontSize: 14,
    textAlign: "center",
    paddingVertical: 16,
  },
});
