import { SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { API_ROUTES, DISH_STATUS_LABELS } from '@eatzy/shared';

export default function HomePlaceholder() {
  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.card}>
        <Text style={styles.title}>易吃 · Eatzy</Text>
        <Text style={styles.subtitle}>
          {DISH_STATUS_LABELS.CAN_COOK} / {DISH_STATUS_LABELS.WANT_TO_TRY}
        </Text>
        <Text style={styles.meta}>Health endpoint: {API_ROUTES.system.healthz}</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#F6F0E2',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    backgroundColor: '#FFFDF6',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E9E1D2',
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: '#1C1C26',
  },
  subtitle: {
    fontSize: 15,
    color: '#B93B26',
    fontWeight: '600',
  },
  meta: {
    fontSize: 12,
    color: '#8C857A',
    marginTop: 8,
  },
});
