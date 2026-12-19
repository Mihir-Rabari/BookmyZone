import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { IconName } from "@/design-system/icons";
import { AppModal } from "./AppModal";
import { Button } from "./Button";
import { FormField, Input } from "./Input";

export function ConfirmModal({
  visible,
  onClose,
  title,
  description,
  confirmLabel = "Confirm",
  confirmIcon = "confirm",
  destructive = false,
  askReason = false,
  loading = false,
  onConfirm,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  confirmIcon?: IconName;
  destructive?: boolean;
  askReason?: boolean;
  loading?: boolean;
  onConfirm: (reason?: string) => void;
  children?: React.ReactNode;
}) {
  const [reason, setReason] = useState("");
  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Cancel" onPress={onClose} />
          <Button
            icon={confirmIcon}
            variant={destructive ? "destructive" : "primary"}
            label={confirmLabel}
            loading={loading}
            onPress={() => onConfirm(askReason ? reason.trim() || undefined : undefined)}
          />
        </View>
      }
    >
      {askReason ? (
        <FormField label="Reason (optional)">
          <Input
            multiline
            value={reason}
            onChangeText={setReason}
            placeholder="Optional note for the audit log"
            maxLength={500}
          />
        </FormField>
      ) : null}
      {children}
    </AppModal>
  );
}

const styles = StyleSheet.create({
  footer: {
    flexDirection: "row",
    gap: 10,
  },
});
