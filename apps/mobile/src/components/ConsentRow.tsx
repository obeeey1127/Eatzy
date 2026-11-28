/**
 * 合规同意条：上架必需（隐私政策 + 用户协议），必须由用户主动勾选。
 * 不做「默认勾选」——那是 App Review 5.1.1 常见的返工点。
 */
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Check } from 'lucide-react-native';

import { LEGAL_COPY } from '../content/onboarding';
import { colors, fonts, radius, space } from '../theme/tokens';

export interface ConsentRowProps {
  checked: boolean;
  onToggle: () => void;
  error?: boolean;
}

export function ConsentRow({ checked, onToggle, error = false }: ConsentRowProps) {
  return (
    <View style={styles.root}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel="同意隐私政策与用户协议"
        onPress={onToggle}
        hitSlop={8}
        style={styles.boxHit}
      >
        <View style={[styles.box, checked ? styles.boxChecked : null]}>
          {checked ? <Check size={13} strokeWidth={2.6} color={colors.onCinnabar} /> : null}
        </View>
      </Pressable>
      <Text style={[styles.text, error ? styles.textError : null]}>
        {LEGAL_COPY.consentPrefix}
        <Text
          style={styles.link}
          onPress={() => {
            void Linking.openURL(LEGAL_COPY.privacyPolicyUrl);
          }}
        >
          {LEGAL_COPY.privacyLabel}
        </Text>
        {LEGAL_COPY.conjunction}
        <Text
          style={styles.link}
          onPress={() => {
            void Linking.openURL(LEGAL_COPY.termsOfServiceUrl);
          }}
        >
          {LEGAL_COPY.termsLabel}
        </Text>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.xs,
  },
  boxHit: {
    paddingTop: 1,
  },
  box: {
    width: 20,
    height: 20,
    borderRadius: radius.sm - 2,
    borderWidth: 1.4,
    borderColor: colors.inkMuted,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgCard,
  },
  boxChecked: {
    borderColor: colors.cinnabar,
    backgroundColor: colors.cinnabar,
  },
  text: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 19,
    color: colors.inkMuted,
  },
  textError: {
    color: colors.cinnabar,
  },
  link: {
    color: colors.cinnabar,
  },
});

export default ConsentRow;