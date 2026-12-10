import 'package:flutter_test/flutter_test.dart';

import 'package:clicker/main.dart';

void main() {
  testWidgets('ClickerApp renders navigation tabs', (WidgetTester tester) async {
    await tester.pumpWidget(const ClickerApp());

    expect(find.text('Chat'), findsOneWidget);
    expect(find.text('Controls'), findsOneWidget);
    expect(find.text('Settings'), findsOneWidget);
  });
}
