/**
 * 表单输入行（v3.0 宣纸手账输入框）：
 * 端方圆角（radius.control）+ 焦点墨线反馈 + 1lh 稳定错误/说明位，不抖动布局。
 */
import { useState, type ReactNode } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';

export interface FormFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  error?: string | null;
  hint?: string;
  secureTextEntry?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: TextInputProps['autoCapitalize'];
  autoComplete?: TextInputProps['autoComplete'];
  textContentType?: TextInputProps['textContentType'];
  maxLength?: number;
  editable?: boolean;
  right?: ReactNode;
  multiline?: boolean;
  numberOfLines?: number;
  returnKeyType?: TextInputProps['returnKeyType'];
  onSubmitEditing?: () => void;
  style?: StyleProp<ViewStyle>;
  inputStyle?: TextInputProps['style'];
}

export function FormField({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  hint,
  secureTextEntry,
  keyboardType = 'default',
  autoCapitalize = 'none',
  autoComplete,
  textContentType,
  maxLength,
  editable = true,
  right,
  multiline = false,
  numberOfLines,
  returnKeyType,
  onSubmitEditing,
  style,
  inputStyle,
}: FormFieldProps) {
  const [focused, setFocused] = useState(false);

  return (
    <View style={[styles.root, style]}>
      <Text style={styles.label}>{label}</Text>
      <View
        style={[
          styles.inputWrap,
          focused ? styles.inputWrapFocused : null,
          error ? styles.inputWrapError : null,
          !editable ? styles.inputWrapDisabled : null,
        ]}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.inkMuted}
          secureTextEntry={secureTextEntry}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoComplete={autoComplete}
          textContentType={textContentType}
          maxLength={maxLength}
          editable={editable}
          multiline={multiline}
          numberOfLines={numberOfLines}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, multiline ? styles.inputMultiline : null, inputStyle]}
        />
        {right}
      </View>
      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : hint ? (
        <Text style={[typography.caption, styles.hint]}>{hint}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 6,
  },
  label: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.lineStrong,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    minHeight: 46,
  },
  inputWrapFocused: {
    borderColor: colors.ink,
  },
  inputWrapError: {
    borderColor: colors.cinnabar,
    backgroundColor: colors.cinnabarWash,
  },
  inputWrapDisabled: {
    backgroundColor: colors.bgSunken,
    opacity: 0.7,
  },
  input: {
    flex: 1,
    paddingVertical: space.sm,
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 22,
    color: colors.ink,
  },
  inputMultiline: {
    minHeight: 88,
    textAlignVertical: 'top',
  },
  error: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 18,
    color: colors.cinnabar,
  },
  hint: {
    color: colors.inkMuted,
  },
});

export default FormField;
