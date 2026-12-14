import 'package:flutter/material.dart';

/// Pocket PC's dark + neon design language.
class Neon {
  static const bg = Color(0xFF07080D);
  static const surface = Color(0xFF0E1018);
  static const surfaceHigh = Color(0xFF151824);
  static const border = Color(0x1FFFFFFF);
  static const text = Color(0xFFEDEFF7);
  static const textMuted = Color(0xFF8A90A6);

  static const cyan = Color(0xFF22E1FF);
  static const violet = Color(0xFF8B5CFF);
  static const lime = Color(0xFF3DFFA2);
  static const pink = Color(0xFFFF4D8D);
  static const amber = Color(0xFFFFC23D);

  static const accentGradient = LinearGradient(
    colors: [cyan, violet],
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
  );

  static const display = 'SpaceGrotesk';

  static Color importanceColor(String importance) {
    switch (importance) {
      case 'must':
        return pink;
      case 'fyi':
        return textMuted;
      default:
        return cyan;
    }
  }

  static String importanceLabel(String importance) {
    switch (importance) {
      case 'must':
        return 'MUST KNOW';
      case 'fyi':
        return 'FYI';
      default:
        return 'USEFUL';
    }
  }

  static List<BoxShadow> glow(Color color, {double strength = 0.45, double blur = 24}) => [
        BoxShadow(color: color.withValues(alpha: strength), blurRadius: blur, spreadRadius: -4),
      ];

  static ThemeData theme() {
    final scheme = ColorScheme.fromSeed(
      seedColor: cyan,
      brightness: Brightness.dark,
    ).copyWith(
      primary: cyan,
      onPrimary: bg,
      secondary: violet,
      surface: surface,
      onSurface: text,
      onSurfaceVariant: textMuted,
      error: pink,
      outline: border,
    );

    const baseText = TextStyle(color: text, letterSpacing: 0.1);
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      colorScheme: scheme,
      scaffoldBackgroundColor: bg,
      splashFactory: InkSparkle.splashFactory,
      textTheme: const TextTheme(
        displaySmall: TextStyle(fontFamily: display, fontWeight: FontWeight.w700, fontSize: 32, height: 1.1, color: text),
        headlineSmall: TextStyle(fontFamily: display, fontWeight: FontWeight.w700, fontSize: 24, height: 1.15, color: text),
        titleLarge: TextStyle(fontFamily: display, fontWeight: FontWeight.w600, fontSize: 20, color: text),
        titleMedium: TextStyle(fontFamily: display, fontWeight: FontWeight.w600, fontSize: 16, color: text),
        bodyLarge: TextStyle(fontSize: 15.5, height: 1.5, color: text),
        bodyMedium: TextStyle(fontSize: 14, height: 1.45, color: text),
        bodySmall: TextStyle(fontSize: 12.5, height: 1.4, color: textMuted),
        labelLarge: TextStyle(fontFamily: display, fontWeight: FontWeight.w600, fontSize: 14, letterSpacing: 0.2),
        labelSmall: TextStyle(fontFamily: display, fontWeight: FontWeight.w600, fontSize: 11, letterSpacing: 1.1),
      ).apply(bodyColor: baseText.color, displayColor: baseText.color),
      appBarTheme: const AppBarTheme(
        backgroundColor: bg,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        centerTitle: false,
        titleTextStyle: TextStyle(fontFamily: display, fontWeight: FontWeight.w700, fontSize: 22, color: text),
      ),
      cardTheme: CardThemeData(
        color: surface,
        elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22), side: const BorderSide(color: border)),
      ),
      dividerTheme: const DividerThemeData(color: border, thickness: 1),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: surfaceHigh,
        hintStyle: const TextStyle(color: textMuted),
        labelStyle: const TextStyle(color: textMuted),
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: const BorderSide(color: border)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: const BorderSide(color: border)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: const BorderSide(color: cyan, width: 1.4)),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: cyan,
          foregroundColor: bg,
          minimumSize: const Size(0, 50),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          textStyle: const TextStyle(fontFamily: display, fontWeight: FontWeight.w700, fontSize: 15),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: text,
          minimumSize: const Size(0, 48),
          side: const BorderSide(color: border),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          textStyle: const TextStyle(fontFamily: display, fontWeight: FontWeight.w600, fontSize: 14),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: cyan,
          textStyle: const TextStyle(fontFamily: display, fontWeight: FontWeight.w600),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: surfaceHigh,
        selectedColor: cyan.withValues(alpha: 0.18),
        side: const BorderSide(color: border),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
        labelStyle: const TextStyle(fontFamily: display, fontWeight: FontWeight.w600, fontSize: 12.5, color: text),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? bg : textMuted),
        trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? cyan : surfaceHigh),
        trackOutlineColor: const WidgetStatePropertyAll(border),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: surfaceHigh,
        contentTextStyle: const TextStyle(color: text),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: const BorderSide(color: border)),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: surface,
        surfaceTintColor: Colors.transparent,
        showDragHandle: true,
        dragHandleColor: border,
      ),
      progressIndicatorTheme: const ProgressIndicatorThemeData(color: cyan, linearTrackColor: surfaceHigh),
    );
  }
}
