import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:clicker/api/clicker_api.dart';
import 'package:clicker/main.dart';
import 'package:clicker/screens/settings_screen.dart';

void main() {
  testWidgets('First launch shows the navigation and asks to connect the PC', (tester) async {
    await tester.pumpWidget(ClickerApp(api: ClickerApi(baseUrl: '')));
    await tester.pump(const Duration(milliseconds: 500));

    expect(find.text('Home'), findsOneWidget);
    expect(find.text('Connect your PC'), findsOneWidget);
    expect(find.text('Scan QR code'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
  });

  test('parsePairingLink accepts Clicker QR links only', () {
    final ok = parsePairingLink('clicker://pair?u=https%3A%2F%2Fpc.example.com&k=abc123');
    expect(ok?.url, 'https://pc.example.com');
    expect(ok?.key, 'abc123');
    expect(ok?.beacon, '');
    expect(parsePairingLink('clicker://pair?u=https%3A%2F%2Fpc.example.com&k=abc&b=pocketpc-1')?.beacon, 'pocketpc-1');
    expect(parsePairingLink('https://example.com'), isNull);
    expect(parsePairingLink('clicker://pair?u=ftp%3A%2F%2Fx&k=1'), isNull);
    expect(parsePairingLink('clicker://pair?u=https%3A%2F%2Fx'), isNull);
  });
}
