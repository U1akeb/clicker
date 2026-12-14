// Renders the app's screens to PNGs with real data from the PC, for design review.
// Run: flutter test screenshots_test --update-goldens   (images go to screenshots_test/out/)
import 'dart:convert';
import 'dart:io';

import 'package:clicker/api/clicker_api.dart';
import 'package:clicker/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

// MARKETING=1 renders website screenshots: neutral demo details and real article photos.
final marketing = Platform.environment['MARKETING'] == '1';
final outDir = marketing ? 'marketing' : 'out';

final fixture = () {
  final f = jsonDecode(File('screenshots_test/fixture.json').readAsStringSync()) as Map<String, dynamic>;
  if (marketing) {
    final o = f['overview'] as Map<String, dynamic>;
    (o['user'] as Map<String, dynamic>)['name'] = 'Sam';
    (o['pc'] as Map<String, dynamic>)['name'] = 'Studio PC';
    (o['pc'] as Map<String, dynamic>)['cpuPercent'] = 23;
    (o['pc'] as Map<String, dynamic>)['memPercent'] = 58;
    (o['chrome'] as Map<String, dynamic>)['connected'] = true;
    for (final s in (f['briefing'] as Map<String, dynamic>)['stories'] as List) {
      s['image'] = '';
    }
    final latest = (o['briefings'] as Map<String, dynamic>)['latest'] as Map<String, dynamic>;
    latest['image'] = '';
  }
  return f;
}();

class FakeApi extends ClickerApi {
  FakeApi() : super(baseUrl: 'https://pc.example.com', bearerToken: 'k');

  @override
  Future<Overview> fetchOverview() async => Overview.fromJson(fixture['overview'] as Map<String, dynamic>);

  @override
  Future<BriefingsInfo> fetchBriefings({int limit = 30}) async {
    final b = fixture['briefing'] as Map<String, dynamic>;
    final stories = b['stories'] as List;
    return BriefingsInfo(
      briefings: [
        BriefingSummary(
          id: b['id'] as String,
          createdAt: DateTime.parse(b['createdAt'] as String).toLocal(),
          headline: b['headline'] as String,
          storyCount: stories.length,
          mustKnow: stories.where((s) => s['importance'] == 'must').length,
          image: '',
        ),
      ],
      times: ['08:00', '20:00'],
      enabled: true,
      nextRunAt: DateTime.now().add(const Duration(hours: 3)),
      running: false,
      lastError: '',
    );
  }

  @override
  Future<Briefing> fetchBriefing(String id) async => Briefing.fromJson(fixture['briefing'] as Map<String, dynamic>);

  @override
  Future<List<FeedSource>> fetchSources() async =>
      (fixture['sources'] as List).map((s) => FeedSource.fromJson(s as Map<String, dynamic>)).toList();

  @override
  Future<({String activeConversationId, List<ConversationSummary> conversations})> fetchConversations() async =>
      (activeConversationId: 'c1', conversations: [ConversationSummary(id: 'c1', title: marketing ? 'Flight to Lisbon' : 'Chrome tabs', updatedAt: '')]);

  @override
  Future<({bool connected, String conversationId, List<ChatMessage> messages})> fetchChat([String? conversationId]) async {
    final now = DateTime.now().toIso8601String();
    return (
      connected: true,
      conversationId: 'c1',
      messages: [
        ChatMessage(id: '1', role: 'user', text: marketing ? 'Find me the cheapest flight to Lisbon on March 14' : 'How many Chrome tabs do I have open?', createdAt: now),
        ChatMessage(
          id: '2',
          role: 'assistant',
          text: marketing
              ? 'Found it. The cheapest flight to Lisbon on March 14 is €89 (TAP, 07:40). I opened it in a new tab, so you can book it when you\'re ready.'
              : 'You have 16 tabs open. The active one is TikTok. Others include WhatsApp, GitHub, YouTube and Google Gemini.',
          createdAt: now,
        ),
        ChatMessage(id: '3', role: 'user', text: marketing ? 'Now play some lofi music on YouTube' : 'Open YouTube and play lofi music', createdAt: now, status: 'running'),
      ],
    );
  }

  @override
  Future<({List<CatalogTopic> topics, List<String> selected})> fetchCatalog() async {
    final c = fixture['catalog'] as Map<String, dynamic>;
    return (
      topics: (c['topics'] as List).map((t) {
        return CatalogTopic(
          id: t['id'] as String,
          label: t['label'] as String,
          emoji: t['emoji'] as String,
          description: t['description'] as String,
          sources: (t['sources'] as List)
              .map((s) => CatalogSource(name: s['name'] as String, url: s['url'] as String, following: s['following'] == true))
              .toList(),
        );
      }).toList(),
      selected: (c['selectedTopics'] as List).cast<String>(),
    );
  }

  @override
  Future<List<PcApp>> fetchApps() async => [
        PcApp(id: 'antigravity', label: 'Antigravity'),
        PcApp(id: 'chrome', label: 'Google Chrome'),
        PcApp(id: 'files', label: 'Files'),
        PcApp(id: 'terminal', label: 'Terminal'),
        PcApp(id: 'code', label: 'VS Code'),
      ];

  @override
  Future<List<Map<String, dynamic>>> fetchTabs() async => [
        {'id': 1, 'title': 'Inbox · Gmail', 'url': 'https://mail.google.com/', 'active': false},
        {'id': 2, 'title': 'YouTube', 'url': 'https://www.youtube.com/', 'active': true},
        {'id': 3, 'title': 'QonjoNet/QonjoCore', 'url': 'https://github.com/QonjoNet/QonjoCore', 'active': false},
      ];
}

Future<void> loadFonts() async {
  final sdk = '${Platform.environment['HOME']}/flutter/bin/cache/artifacts/material_fonts';
  Future<void> load(String family, List<String> files) async {
    final loader = FontLoader(family);
    for (final f in files) {
      final bytes = File(f).readAsBytesSync();
      loader.addFont(Future.value(ByteData.view(bytes.buffer)));
    }
    await loader.load();
  }

  await load('Roboto', ['$sdk/Roboto-Regular.ttf', '$sdk/Roboto-Medium.ttf', '$sdk/Roboto-Bold.ttf']);
  await load('MaterialIcons', ['$sdk/MaterialIcons-Regular.otf']);
  await load('SpaceGrotesk', [for (final w in [400, 500, 600, 700]) 'assets/fonts/SpaceGrotesk-$w.ttf']);
}

void main() {
  setUpAll(loadFonts);

  Future<void> boot(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 2.625;
    await tester.pumpWidget(ClickerApp(api: FakeApi()));
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 2));
  }

  Future<void> shot(WidgetTester tester, String name) async {
    await tester.pump(const Duration(seconds: 2));
    await tester.pump(const Duration(seconds: 2));
    // Let real image files finish loading before capturing.
    await tester.runAsync(() async {
      for (final el in find.byType(Image).evaluate()) {
        final image = (el.widget as Image).image;
        if (image is FileImage) await precacheImage(image, el);
      }
    });
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(milliseconds: 100));
    await expectLater(find.byType(ClickerApp), matchesGoldenFile('$outDir/$name.png'));
  }

  Future<void> finish(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox.shrink());
    tester.view.resetPhysicalSize();
  }

  testWidgets('home', (tester) async {
    await boot(tester);
    await shot(tester, '1-home');
    await tester.drag(find.byType(ListView).first, const Offset(0, -700));
    await shot(tester, '2-home-scrolled');
    await finish(tester);
  });

  testWidgets('briefings', (tester) async {
    await boot(tester);
    await tester.tap(find.byIcon(Icons.auto_awesome_outlined));
    await shot(tester, '3-briefings');
    await tester.drag(find.byType(CustomScrollView).first, const Offset(0, -900));
    await shot(tester, '4-briefings-stories');
    await tester.tap(find.text((fixture['briefing']['stories'] as List)[1]['title'] as String));
    await tester.pump(const Duration(seconds: 1));
    await shot(tester, '5-story');
    await finish(tester);
  });

  testWidgets('sources', (tester) async {
    await boot(tester);
    await tester.tap(find.byIcon(Icons.auto_awesome_outlined));
    await tester.pump(const Duration(seconds: 1));
    await tester.tap(find.byIcon(Icons.rss_feed_rounded));
    await tester.pump(const Duration(seconds: 1));
    await shot(tester, '6-sources');
    await finish(tester);
  });

  testWidgets('topics', (tester) async {
    await boot(tester);
    await tester.tap(find.byIcon(Icons.auto_awesome_outlined));
    await tester.pump(const Duration(seconds: 1));
    await tester.tap(find.byIcon(Icons.interests_rounded).first);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    await tester.tap(find.text('Movies & TV'));
    await tester.tap(find.text('Sports'));
    await shot(tester, '9-topics');
    await tester.tap(find.textContaining('Next: choose sites'));
    await tester.pump(const Duration(seconds: 1));
    await tester.drag(find.byType(ListView).last, const Offset(0, -1400));
    await shot(tester, '10-topic-sources');
    await finish(tester);
  });

  testWidgets('agent + control', (tester) async {
    await boot(tester);
    await tester.tap(find.byIcon(Icons.forum_outlined));
    await shot(tester, '7-agent');
    await tester.tap(find.byIcon(Icons.mouse_outlined));
    await shot(tester, '8-control');
    await finish(tester);
  });
}
