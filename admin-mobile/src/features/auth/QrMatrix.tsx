import QRCode from "qrcode";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";

/**
 * Pure React Native QR matrix renderer using `qrcode`'s browser/JS encoder (no canvas or SVG dependency).
 */
export function QrMatrix({ value, size = 196 }: { value: string; size?: number }) {
  const matrix = useMemo(() => {
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
      const count = qr.modules.size;
      const data = qr.modules.data;
      const rows: boolean[][] = [];
      for (let r = 0; r < count; r++) {
        const row: boolean[] = [];
        for (let c = 0; c < count; c++) {
          row.push(Boolean(data[r * count + c]));
        }
        rows.push(row);
      }
      return { rows, count };
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) return null;

  const pad = 10;
  const cell = Math.floor((size - pad * 2) / matrix.count);
  const actualSize = cell * matrix.count + pad * 2;

  return (
    <View style={[styles.wrap, { width: actualSize, height: actualSize, padding: pad }]}>
      {matrix.rows.map((row, r) => (
        <View key={r} style={styles.row}>
          {row.map((dark, c) => (
            <View
              key={c}
              style={{
                width: cell,
                height: cell,
                backgroundColor: dark ? "#000000" : "#FFFFFF",
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E1E6E3",
    alignSelf: "center",
  },
  row: {
    flexDirection: "row",
  },
});
