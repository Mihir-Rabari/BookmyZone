import { forwardRef, useState, type ComponentRef } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { Icon } from "@/design-system/icons";
import { radius, useTheme } from "@/design-system/theme";

export interface InputProps extends TextInputProps {
  multiline?: boolean;
  error?: boolean;
}

export const Input = forwardRef<ComponentRef<typeof TextInput>, InputProps>(function Input(
  { style, multiline, error, editable = true, ...rest },
  ref,
) {
  const theme = useTheme();
  return (
    <TextInput
      ref={ref}
      editable={editable}
      multiline={multiline}
      placeholderTextColor={theme.foregroundSubtle}
      textAlignVertical={multiline ? "top" : "center"}
      style={[
        styles.input,
        multiline && styles.multiline,
        {
          backgroundColor: editable ? theme.surface : theme.surfaceMuted,
          borderColor: error ? theme.danger : theme.border,
          color: theme.foreground,
        },
        style,
      ]}
      {...rest}
    />
  );
});

export const PasswordInput = forwardRef<
  ComponentRef<typeof TextInput>,
  Omit<InputProps, "secureTextEntry" | "multiline">
>(function PasswordInput({ style, error, editable = true, ...rest }, ref) {
  const theme = useTheme();
  const [visible, setVisible] = useState(false);

  return (
    <View
      style={[
        styles.passwordWrap,
        {
          backgroundColor: editable ? theme.surface : theme.surfaceMuted,
          borderColor: error ? theme.danger : theme.border,
        },
      ]}
    >
      <TextInput
        ref={ref}
        editable={editable}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={theme.foregroundSubtle}
        textAlignVertical="center"
        style={[styles.passwordInput, { color: theme.foreground }, style]}
        {...rest}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={visible ? "Hide password" : "Show password"}
        hitSlop={6}
        onPress={() => setVisible((v) => !v)}
        style={({ pressed }) => [styles.eyeBtn, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Icon name={visible ? "eyeOff" : "eye"} size={20} color={theme.foregroundMuted} />
      </Pressable>
    </View>
  );
});

export function FormField({
  label,
  help,
  error,
  required,
  children,
}: {
  label: string;
  help?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.foreground }]}>
        {label}
        {required ? <Text style={{ color: theme.danger }}> *</Text> : null}
      </Text>
      {children}
      {error ? (
        <Text style={[styles.error, { color: theme.tones.danger.fg }]}>{error}</Text>
      ) : help ? (
        <Text style={[styles.help, { color: theme.foregroundSubtle }]}>{help}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
  },
  input: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  passwordWrap: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },
  passwordInput: {
    flex: 1,
    minWidth: 0,
    paddingLeft: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  multiline: {
    minHeight: 84,
    paddingTop: 10,
  },
  help: {
    fontSize: 12,
    lineHeight: 16,
  },
  error: {
    fontSize: 12,
    fontWeight: "500",
    lineHeight: 16,
  },
});
