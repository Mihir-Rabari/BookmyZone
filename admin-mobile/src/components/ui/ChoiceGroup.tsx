import { Pressable, StyleSheet, Text, View } from "react-native";
import { radius, useTheme } from "@/design-system/theme";

export interface ChoiceOption {
  value: string;
  label: string;
  hint?: string;
  disabled?: boolean;
}

export function ChoiceGroup({
  accessibilityLabel,
  value,
  onChange,
  options,
  tile = false,
}: {
  accessibilityLabel: string;
  value: string;
  onChange: (value: string) => void;
  options: ChoiceOption[];
  tile?: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      style={tile ? styles.tileGrid : styles.row}
    >
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled: Boolean(o.disabled) }}
            disabled={o.disabled}
            onPress={() => onChange(o.value)}
            style={({ pressed }) => [
              styles.option,
              tile ? styles.tile : styles.pill,
              {
                backgroundColor: selected ? theme.primarySubtle : theme.surfaceMuted,
                borderColor: selected ? theme.primary : theme.border,
                opacity: o.disabled ? 0.45 : pressed ? 0.85 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.label,
                { color: selected ? theme.primaryText : theme.foreground },
              ]}
            >
              {o.label}
            </Text>
            {o.hint ? (
              <Text style={[styles.hint, { color: theme.foregroundSubtle }]}>{o.hint}</Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  tileGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  option: {
    borderRadius: radius.md,
    borderWidth: 1.5,
    minHeight: 44,
    justifyContent: "center",
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  tile: {
    width: "48%",
    flexGrow: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 2,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
  },
  hint: {
    fontSize: 12,
    lineHeight: 16,
  },
});
