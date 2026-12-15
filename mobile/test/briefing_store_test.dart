import 'dart:io';

import 'package:clicker/api/clicker_api.dart';
import 'package:clicker/briefing_store.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> briefing(String id, String headline) => {
      'id': id,
      'createdAt': '2026-12-15T05:00:00.000Z',
      'headline': headline,
      'overview': 'Overview',
      'stories': [
        {'id': 's1', 'title': 'Big one', 'summary': 'x', 'importance': 'must', 'topic': 'AI', 'sources': [], 'image': 'https://img/1.jpg'},
        {'id': 's2', 'title': 'Small one', 'summary': 'y', 'importance': 'fyi', 'topic': 'AI', 'sources': []},
      ],
      'stats': {'sources': 4, 'newItems': 20},
    };

void main() {
  late Directory tmp;
  late BriefingStore store;

  setUp(() async {
    tmp = await Directory.systemTemp.createTemp('briefings');
    store = BriefingStore(Directory('${tmp.path}/briefings'));
  });
  tearDown(() => tmp.delete(recursive: true));

  test('keeps briefings, newest first, with summaries', () async {
    await store.saveBriefing(briefing('2026-12-14_200000', 'Evening'));
    await store.saveBriefing(briefing('2026-12-15_080000', 'Morning'));
    final list = await store.summaries();
    expect(list.map((b) => b['headline']), ['Morning', 'Evening']);
    expect(list.first['storyCount'], 2);
    expect(list.first['mustKnow'], 1);
    expect(list.first['image'], 'https://img/1.jpg');
  });

  test('briefings work when the PC is unreachable, and feedback waits for it', () async {
    await store.saveBriefing(briefing('2026-12-15_080000', 'Morning'));
    await store.saveInfo({'sourceCount': 8});
    // Nothing listens on port 9: the PC is "off".
    final api = ClickerApi(baseUrl: 'http://127.0.0.1:9', bearerToken: 'k')..briefingStore = store;

    final info = await api.fetchBriefings();
    expect(info.offline, isTrue);
    expect(info.sourceCount, 8);
    expect(info.briefings.single.headline, 'Morning');

    final b = await api.fetchBriefing('2026-12-15_080000');
    expect(b.stories.length, 2);

    final synced = await api.sendStoryFeedback('2026-12-15_080000', 's1', 'save');
    expect(synced, isFalse);
    expect((await store.pendingFeedback()).single['action'], 'save');
    expect((await api.fetchBriefing('2026-12-15_080000')).stories.first.saved, isTrue);
  });

  test('without anything saved, an unreachable PC is still an error', () async {
    final api = ClickerApi(baseUrl: 'http://127.0.0.1:9', bearerToken: 'k')..briefingStore = store;
    expect(api.fetchBriefings(), throwsA(anything));
  });
}
