import { Image, StyleSheet, View } from "react-native";

const FAVICON_SOURCE = require("../../../assets/icon.png");

/**
 * Admin site favicon logo (#0F172A rounded tile + pixel-block B).
 */
export function BrandLogo({ size = 32 }: { size?: number }) {
  const borderRadius = Math.round(size * 0.25);
  return (
    <View style={[styles.wrap, { width: size, height: size, borderRadius }]}>
      <Image
        source={FAVICON_SOURCE}
        style={{ width: size, height: size }}
        resizeMode="cover"
        accessibilityLabel="Book My Zone logo"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: "#0F172A",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
});
