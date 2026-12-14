import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/clicker_api.dart';
import '../theme.dart';
import '../widgets/neon.dart';

/// Two steps: pick the topics you're into, then pick the sites for those topics.
/// Returns true when the user saved changes.
class TopicsScreen extends StatefulWidget {
  const TopicsScreen({super.key, required this.api});

  final ClickerApi api;

  @override
  State<TopicsScreen> createState() => _TopicsScreenState();
}

const _topicIcons = <String, (IconData, Color)>{
  'ai': (Icons.auto_awesome_rounded, Neon.cyan),
  'tech': (Icons.devices_rounded, Neon.violet),
  'dev': (Icons.code_rounded, Neon.lime),
  'movies': (Icons.movie_filter_rounded, Neon.pink),
  'sports': (Icons.sports_soccer_rounded, Neon.lime),
  'music': (Icons.headphones_rounded, Neon.violet),
  'gaming': (Icons.sports_esports_rounded, Neon.cyan),
  'science': (Icons.rocket_launch_rounded, Neon.amber),
  'health': (Icons.health_and_safety_rounded, Neon.pink),
  'business': (Icons.trending_up_rounded, Neon.lime),
  'crypto': (Icons.currency_bitcoin_rounded, Neon.amber),
  'world': (Icons.public_rounded, Neon.cyan),
  'africa': (Icons.flag_rounded, Neon.amber),
};

class _TopicsScreenState extends State<TopicsScreen> {
  List<CatalogTopic> _topics = [];
  final Set<String> _selectedTopics = {};
  final Set<String> _selectedSources = {};
  int _step = 0;
  bool _loading = true;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final data = await widget.api.fetchCatalog();
      if (!mounted) return;
      setState(() {
        _topics = data.topics;
        _selectedTopics.addAll(data.selected);
        for (final t in data.topics) {
          for (final s in t.sources) {
            if (s.following) {
              _selectedSources.add(s.url);
              // Older setups saved no topics; infer them from followed sources.
              if (data.selected.isEmpty) _selectedTopics.add(t.id);
            }
          }
        }
        _loading = false;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = errorText(e);
        });
      }
    }
  }

  void _toggleTopic(CatalogTopic t) {
    HapticFeedback.selectionClick();
    setState(() {
      if (_selectedTopics.remove(t.id)) {
        // Drop sources that only belong to this topic.
        final stillWanted = _topics.where((x) => _selectedTopics.contains(x.id)).expand((x) => x.sources).map((s) => s.url).toSet();
        _selectedSources.removeWhere((url) => t.sources.any((s) => s.url == url) && !stillWanted.contains(url));
      } else {
        _selectedTopics.add(t.id);
        // Start with the top 3 sources picked for a new topic.
        if (!t.sources.any((s) => _selectedSources.contains(s.url))) {
          _selectedSources.addAll(t.sources.take(3).map((s) => s.url));
        }
      }
    });
  }

  void _toggleSource(CatalogSource s) {
    HapticFeedback.selectionClick();
    setState(() {
      if (!_selectedSources.remove(s.url)) _selectedSources.add(s.url);
    });
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      final res = await widget.api.applyCatalog(_selectedTopics.toList(), _selectedSources.toList());
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      final parts = [
        if (res.added.isNotEmpty) 'Added ${res.added.length}',
        if (res.removed.isNotEmpty) 'removed ${res.removed.length}',
      ];
      toast(context, parts.isEmpty ? 'Saved your interests' : '${parts.join(', ')} sources ✨');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) {
        setState(() => _saving = false);
        toast(context, errorText(e));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: _step == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) setState(() => _step = 0);
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(_step == 0 ? 'Your interests' : 'Pick your sources'),
          leading: IconButton(
            icon: Icon(_step == 0 ? Icons.close_rounded : Icons.arrow_back_rounded),
            onPressed: () => _step == 0 ? Navigator.of(context).pop(false) : setState(() => _step = 0),
          ),
        ),
        body: _loading
            ? const Padding(padding: EdgeInsets.all(16), child: Skeleton(height: 400, radius: 22))
            : _error != null
                ? EmptyState(icon: Icons.wifi_off_rounded, title: 'Can\'t load topics', message: _error!)
                : AnimatedSwitcher(
                    duration: const Duration(milliseconds: 300),
                    child: _step == 0 ? _topicsStep() : _sourcesStep(),
                  ),
        bottomNavigationBar: _loading || _error != null
            ? null
            : SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                  child: _step == 0
                      ? NeonButton(
                          label: _selectedTopics.isEmpty ? 'Pick at least one' : 'Next: choose sites (${_selectedTopics.length})',
                          icon: Icons.arrow_forward_rounded,
                          expand: true,
                          onPressed: _selectedTopics.isEmpty ? null : () => setState(() => _step = 1),
                        )
                      : NeonButton(
                          label: 'Save · ${_selectedSources.length} sources',
                          icon: Icons.check_rounded,
                          expand: true,
                          loading: _saving,
                          onPressed: _save,
                        ),
                ),
              ),
      ),
    );
  }

  Widget _topicsStep() {
    return ListView(
      key: const ValueKey('topics'),
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 0, 4, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              GradientText('What are you into?', style: Theme.of(context).textTheme.headlineSmall),
              const SizedBox(height: 6),
              Text('Pick as many as you like. Your briefing will cover these.', style: Theme.of(context).textTheme.bodySmall),
            ],
          ),
        ),
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 12,
          crossAxisSpacing: 12,
          childAspectRatio: 1.15,
          children: [for (final t in _topics) _topicTile(t)],
        ),
      ],
    );
  }

  Widget _topicTile(CatalogTopic t) {
    final selected = _selectedTopics.contains(t.id);
    return AnimatedScale(
      scale: selected ? 1.0 : 0.97,
      duration: const Duration(milliseconds: 200),
      child: GlassCard(
        gradientBorder: selected,
        glow: selected ? Neon.cyan : null,
        color: selected ? Neon.surfaceHigh : null,
        padding: const EdgeInsets.all(14),
        onTap: () => _toggleTopic(t),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Builder(builder: (context) {
                  final (icon, color) = _topicIcons[t.id] ?? (Icons.tag_rounded, Neon.cyan);
                  return Container(
                    width: 42,
                    height: 42,
                    decoration: BoxDecoration(
                      color: color.withValues(alpha: selected ? 0.2 : 0.1),
                      borderRadius: BorderRadius.circular(13),
                      boxShadow: selected ? Neon.glow(color, strength: 0.4, blur: 18) : null,
                    ),
                    child: Icon(icon, color: color, size: 23),
                  );
                }),
                const Spacer(),
                AnimatedSwitcher(
                  duration: const Duration(milliseconds: 200),
                  child: selected
                      ? const Icon(Icons.check_circle_rounded, key: ValueKey(1), color: Neon.cyan)
                      : const Icon(Icons.circle_outlined, key: ValueKey(0), color: Neon.border),
                ),
              ],
            ),
            const Spacer(),
            Text(t.label, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 2),
            Text(t.description, maxLines: 2, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodySmall?.copyWith(fontSize: 11.5)),
          ],
        ),
      ),
    );
  }

  Widget _sourcesStep() {
    final chosen = _topics.where((t) => _selectedTopics.contains(t.id)).toList();
    return ListView(
      key: const ValueKey('sources'),
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
          child: Text('Tap to choose. Pocket PC reads these for you and only reports what\'s new.', style: Theme.of(context).textTheme.bodySmall),
        ),
        for (final t in chosen) ...[
          SectionHeader(t.label),
          for (final s in t.sources) _sourceTile(s),
        ],
      ],
    );
  }

  Widget _sourceTile(CatalogSource s) {
    final selected = _selectedSources.contains(s.url);
    final host = (Uri.tryParse(s.url)?.host ?? '').replaceFirst('www.', '').replaceFirst('feeds.', '');
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: GlassCard(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        color: selected ? Neon.surfaceHigh : null,
        onTap: () => _toggleSource(s),
        child: Row(
          children: [
            Container(
              width: 34,
              height: 34,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: selected ? Neon.accentGradient : null,
                color: selected ? null : Neon.bg,
                border: Border.all(color: selected ? Colors.transparent : Neon.border),
              ),
              child: Text(
                s.name.characters.first.toUpperCase(),
                style: TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w700, color: selected ? Neon.bg : Neon.textMuted),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(s.name, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontSize: 15)),
                  Text(host, style: Theme.of(context).textTheme.bodySmall),
                ],
              ),
            ),
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 200),
              child: selected
                  ? const Icon(Icons.check_circle_rounded, key: ValueKey(1), color: Neon.cyan)
                  : const Icon(Icons.add_circle_outline_rounded, key: ValueKey(0), color: Neon.textMuted),
            ),
          ],
        ),
      ),
    );
  }
}
