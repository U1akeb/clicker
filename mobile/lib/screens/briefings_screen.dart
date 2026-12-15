import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/clicker_api.dart';
import '../theme.dart';
import '../widgets/neon.dart';
import 'topics_screen.dart';

typedef AskAgent = void Function(String prompt);

class BriefingsScreen extends StatefulWidget {
  const BriefingsScreen({super.key, required this.api, required this.onAskAgent, this.openBriefingId});

  final ClickerApi api;
  final AskAgent onAskAgent;
  final ValueNotifier<String?>? openBriefingId;

  @override
  State<BriefingsScreen> createState() => _BriefingsScreenState();
}

class _BriefingsScreenState extends State<BriefingsScreen> {
  BriefingsInfo? _info;
  Briefing? _briefing;
  int _sourceCount = 0;
  bool _loading = true;

  /// The PC couldn't be reached: showing the briefings saved on this phone.
  bool _offline = false;
  bool _toldQueued = false;
  bool _running = false;
  String? _error;
  String _filter = 'all';
  Timer? _poller;
  Timer? _retry;

  @override
  void initState() {
    super.initState();
    widget.openBriefingId?.addListener(_onOpenRequest);
    _load();
    // Recover on its own after a network hiccup.
    _retry = Timer.periodic(const Duration(seconds: 20), (_) {
      if ((_error != null || _offline) && !_running) _load();
    });
  }

  @override
  void dispose() {
    widget.openBriefingId?.removeListener(_onOpenRequest);
    _poller?.cancel();
    _retry?.cancel();
    super.dispose();
  }

  void _onOpenRequest() {
    final id = widget.openBriefingId?.value;
    if (id != null) _openBriefing(id);
  }

  Future<void> _load({String? briefingId}) async {
    if (!widget.api.isConfigured) {
      setState(() {
        _loading = false;
        _error = 'Connect to your PC in Settings first.';
      });
      return;
    }
    // Show what's saved on the phone right away; the PC (if reachable) updates it a moment later.
    if (_briefing == null) {
      final cached = await widget.api.cachedBriefings();
      if (cached != null && mounted && _briefing == null) {
        final id = briefingId ?? cached.briefings.first.id;
        final briefing = await widget.api.cachedBriefing(id);
        if (mounted && _briefing == null) {
          setState(() {
            _info = cached;
            _sourceCount = cached.sourceCount ?? _sourceCount;
            _briefing = briefing;
            _loading = false;
          });
        }
      }
    }
    try {
      final info = await widget.api.fetchBriefings();
      var sourceCount = info.sourceCount ?? _sourceCount;
      if (!info.offline) {
        try {
          sourceCount = (await widget.api.fetchSources()).where((s) => s.enabled).length;
        } catch (_) {}
      }
      final id = briefingId ?? _briefing?.id ?? (info.briefings.isNotEmpty ? info.briefings.first.id : null);
      final briefing = id != null ? await widget.api.fetchBriefing(id) : null;
      if (!mounted) return;
      setState(() {
        _info = info;
        _offline = info.offline;
        _sourceCount = sourceCount;
        _briefing = briefing;
        _running = info.running;
        _loading = false;
        _error = null;
      });
      if (info.running) _startPolling();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = errorText(e);
      });
    }
  }

  Future<void> _openBriefing(String id) async {
    setState(() => _filter = 'all');
    await _load(briefingId: id);
  }

  void _startPolling() {
    _poller?.cancel();
    final before = _info?.briefings.isNotEmpty == true ? _info!.briefings.first.id : null;
    _poller = Timer.periodic(const Duration(seconds: 4), (timer) async {
      try {
        final info = await widget.api.fetchBriefings(limit: 1);
        if (info.running) return;
        timer.cancel();
        final latest = info.briefings.isNotEmpty ? info.briefings.first.id : null;
        if (!mounted) return;
        setState(() => _running = false);
        if (info.lastError.isNotEmpty) {
          toast(context, 'Briefing failed: ${info.lastError}');
        } else if (latest != null && latest != before) {
          HapticFeedback.mediumImpact();
          toast(context, 'Your new briefing is ready ✨');
          await _load(briefingId: latest);
        } else {
          toast(context, 'Nothing new on your sites since last time.');
          await _load();
        }
      } catch (_) {}
    });
  }

  Future<void> _runNow() async {
    if (_offline) {
      toast(context, 'Your PC is offline, so it can\'t write a new briefing right now.');
      return;
    }
    setState(() => _running = true);
    try {
      await widget.api.runBriefingNow();
      _startPolling();
    } catch (e) {
      if (!mounted) return;
      setState(() => _running = false);
      toast(context, errorText(e));
    }
  }

  Future<void> _feedback(Story story, String action) async {
    final briefing = _briefing;
    if (briefing == null) return;
    setState(() {
      if (action == 'save') story.saved = true;
      if (action == 'unsave') story.saved = false;
      if (action == 'dismiss') story.dismissed = true;
    });
    try {
      final synced = await widget.api.sendStoryFeedback(briefing.id, story.id, action);
      if (!synced && !_toldQueued && mounted) {
        _toldQueued = true;
        toast(context, 'Saved on your phone. It syncs when your PC is back.');
      }
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  void _askAbout(Story story) {
    if (_offline) {
      toast(context, 'Asking about a story needs your PC, and it\'s offline right now.');
      return;
    }
    _feedback(story, 'more');
    final link = story.sources.isNotEmpty ? '\nSource: ${story.sources.first.url}' : '';
    widget.onAskAgent('Tell me more about this news, explain it simply and what it means for me: "${story.title}". ${story.summary}$link');
  }

  List<Story> get _visibleStories {
    final stories = (_briefing?.stories ?? []).where((s) => !s.dismissed);
    switch (_filter) {
      case 'all':
        return stories.toList();
      case 'must':
        return stories.where((s) => s.importance == 'must').toList();
      case 'saved':
        return stories.where((s) => s.saved).toList();
      default:
        return stories.where((s) => s.topic == _filter).toList();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          color: Neon.cyan,
          backgroundColor: Neon.surfaceHigh,
          onRefresh: _load,
          child: CustomScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            slivers: [
              SliverToBoxAdapter(child: _header()),
              if (_loading)
                SliverToBoxAdapter(child: _skeletons())
              else if (_error != null && _briefing == null)
                SliverToBoxAdapter(
                  child: EmptyState(
                    icon: Icons.wifi_off_rounded,
                    title: 'Can\'t reach your PC',
                    message: _error!,
                    action: OutlinedButton(onPressed: _load, child: const Text('Try again')),
                  ),
                )
              else if (_briefing == null)
                SliverToBoxAdapter(child: _noBriefingYet())
              else ...[
                SliverToBoxAdapter(child: _hero(_briefing!)),
                SliverToBoxAdapter(child: _filters(_briefing!)),
                if (_visibleStories.isEmpty)
                  SliverToBoxAdapter(
                    child: EmptyState(
                      icon: _filter == 'saved' ? Icons.bookmark_outline_rounded : Icons.filter_alt_off_rounded,
                      title: _filter == 'saved' ? 'Nothing saved yet' : 'No stories here',
                      message: _filter == 'saved'
                          ? 'Tap the bookmark on a story to keep it here. Saving also teaches your briefing what you like.'
                          : 'Try another filter.',
                    ),
                  )
                else
                  SliverPadding(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 120),
                    sliver: SliverList.separated(
                      itemCount: _visibleStories.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 16),
                      itemBuilder: (context, i) => _StoryCard(
                        key: ValueKey(_visibleStories[i].id),
                        story: _visibleStories[i],
                        index: i,
                        onOpen: () => _openStory(_visibleStories[i]),
                        onSave: (s) => _feedback(s, s.saved ? 'unsave' : 'save'),
                        onDismiss: (s) => _feedback(s, 'dismiss'),
                        onAsk: _askAbout,
                      ),
                    ),
                  ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _header() {
    final next = _info?.nextRunAt;
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 14, 10, 4),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                GradientText('Briefings', style: Theme.of(context).textTheme.displaySmall),
                const SizedBox(height: 4),
                Row(
                  children: [
                    if (_offline) ...[
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(
                          color: Neon.amber.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(99),
                          border: Border.all(color: Neon.amber.withValues(alpha: 0.5)),
                        ),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.cloud_off_rounded, size: 12, color: Neon.amber),
                            SizedBox(width: 5),
                            Text('Offline · saved on phone', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Neon.amber)),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                    ],
                    Flexible(
                      child: Text(
                        [
                          if (next != null && !_offline) 'Next at ${hhmm(next)}',
                          if (!_offline) '$_sourceCount sources',
                          if (_offline && _info != null) '${_info!.briefings.length} saved',
                        ].join(' · '),
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: 'Your interests',
            onPressed: _openTopics,
            icon: const Icon(Icons.interests_rounded),
          ),
          IconButton(
            tooltip: 'Past briefings',
            onPressed: _info == null ? null : _showHistory,
            icon: const Icon(Icons.history_rounded),
          ),
          IconButton(
            tooltip: 'Your sources',
            onPressed: _showSources,
            icon: const Icon(Icons.rss_feed_rounded),
          ),
        ],
      ),
    );
  }

  Widget _skeletons() {
    return const Padding(
      padding: EdgeInsets.all(16),
      child: Column(
        children: [
          Skeleton(height: 210, radius: 24),
          SizedBox(height: 18),
          Skeleton(height: 36, radius: 999),
          SizedBox(height: 18),
          Skeleton(height: 300, radius: 22),
        ],
      ),
    );
  }

  Widget _noBriefingYet() {
    return EmptyState(
      icon: Icons.auto_awesome_rounded,
      title: 'Your first briefing',
      message: _sourceCount == 0
          ? 'Add the websites you want to follow, then Pocket PC reads them for you twice a day.'
          : 'Pocket PC will read your $_sourceCount sources and pick out what matters.',
      action: _sourceCount == 0
          ? NeonButton(label: 'Pick your interests', icon: Icons.interests_rounded, onPressed: _openTopics)
          : NeonButton(label: 'Brief me now', icon: Icons.bolt_rounded, loading: _running, onPressed: _runNow),
    );
  }

  Widget _hero(Briefing b) {
    final visible = b.stories.where((s) => !s.dismissed).toList();
    final must = visible.where((s) => s.importance == 'must').length;
    final isLatest = _info?.briefings.isNotEmpty == true && _info!.briefings.first.id == b.id;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
      child: GlassCard(
        gradientBorder: true,
        glow: Neon.violet,
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.wb_twilight_rounded, size: 16, color: Neon.amber.withValues(alpha: 0.9)),
                const SizedBox(width: 6),
                Text(
                  '${dayLabel(b.createdAt).toUpperCase()} · ${hhmm(b.createdAt)}',
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(color: Neon.amber),
                ),
                const Spacer(),
                if (!isLatest)
                  TextButton(
                    onPressed: () => _openBriefing(_info!.briefings.first.id),
                    child: const Text('Latest →'),
                  ),
              ],
            ),
            const SizedBox(height: 12),
            Text(b.headline, style: Theme.of(context).textTheme.headlineSmall),
            if (b.overview.isNotEmpty) ...[
              const SizedBox(height: 10),
              Text(b.overview, style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: Neon.textMuted)),
            ],
            const SizedBox(height: 16),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                _Stat(icon: Icons.article_outlined, label: '${visible.length} stories'),
                if (must > 0) _Stat(icon: Icons.local_fire_department_rounded, label: '$must must-know', color: Neon.pink),
                _Stat(icon: Icons.public_rounded, label: '${b.sourceCount} sites read'),
              ],
            ),
            const SizedBox(height: 18),
            if (_running)
              const _ReadingIndicator()
            else
              NeonButton(label: 'Brief me now', icon: Icons.bolt_rounded, expand: true, onPressed: _runNow),
          ],
        ),
      ),
    );
  }

  Widget _filters(Briefing b) {
    final topics = <String>{for (final s in b.stories.where((s) => !s.dismissed)) s.topic}.toList();
    final chips = <(String, String)>[
      ('all', 'All'),
      ('must', 'Must know'),
      ('saved', 'Saved'),
      for (final t in topics) (t, t),
    ];
    return SizedBox(
      height: 58,
      child: ListView.separated(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 6),
        scrollDirection: Axis.horizontal,
        itemCount: chips.length,
        separatorBuilder: (_, _) => const SizedBox(width: 8),
        itemBuilder: (context, i) {
          final (id, label) = chips[i];
          final selected = _filter == id;
          return ChoiceChip(
            avatar: id == 'must'
                ? const Icon(Icons.local_fire_department_rounded, size: 16, color: Neon.pink)
                : id == 'saved'
                    ? Icon(Icons.bookmark_rounded, size: 15, color: selected ? Neon.cyan : Neon.textMuted)
                    : null,
            label: Text(label),
            selected: selected,
            showCheckmark: false,
            side: BorderSide(color: selected ? Neon.cyan : Neon.border),
            labelStyle: TextStyle(
              fontFamily: Neon.display,
              fontWeight: FontWeight.w600,
              fontSize: 12.5,
              color: selected ? Neon.cyan : Neon.text,
            ),
            onSelected: (_) {
              HapticFeedback.selectionClick();
              setState(() => _filter = id);
            },
          );
        },
      ),
    );
  }

  void _openStory(Story story) {
    Navigator.of(context).push(
      PageRouteBuilder(
        transitionDuration: const Duration(milliseconds: 380),
        reverseTransitionDuration: const Duration(milliseconds: 300),
        pageBuilder: (_, _, _) => StoryPage(
          story: story,
          onSave: () => _feedback(story, story.saved ? 'unsave' : 'save'),
          onAsk: () {
            Navigator.of(context).pop();
            _askAbout(story);
          },
        ),
        transitionsBuilder: (_, anim, _, child) => FadeTransition(
          opacity: CurvedAnimation(parent: anim, curve: Curves.easeOut),
          child: child,
        ),
      ),
    );
  }

  void _showHistory() {
    final list = _info?.briefings ?? [];
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.7,
        maxChildSize: 0.92,
        builder: (ctx, scroll) => ListView(
          controller: scroll,
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 32),
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 0, 4, 12),
              child: Text('Past briefings', style: Theme.of(context).textTheme.titleLarge),
            ),
            if (list.isEmpty) const Text('No briefings yet.'),
            for (final b in list)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: GlassCard(
                  padding: const EdgeInsets.all(12),
                  color: b.id == _briefing?.id ? Neon.surfaceHigh : null,
                  onTap: () {
                    Navigator.of(ctx).pop();
                    _openBriefing(b.id);
                  },
                  child: Row(
                    children: [
                      ClipRRect(
                        borderRadius: BorderRadius.circular(12),
                        child: SizedBox(width: 64, height: 64, child: NetImage(b.image, seed: b.id)),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('${dayLabel(b.createdAt)} · ${hhmm(b.createdAt)}',
                                style: Theme.of(context).textTheme.labelSmall?.copyWith(color: Neon.cyan)),
                            const SizedBox(height: 4),
                            Text(b.headline, maxLines: 2, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleMedium),
                            const SizedBox(height: 4),
                            Text('${b.storyCount} stories${b.mustKnow > 0 ? ' · ${b.mustKnow} must-know' : ''}',
                                style: Theme.of(context).textTheme.bodySmall),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _openTopics() async {
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => TopicsScreen(api: widget.api)),
    );
    if (saved == true) _load();
  }

  void _showSources() {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => SourcesSheet(api: widget.api),
    ).then((_) => _load());
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.icon, required this.label, this.color = Neon.textMuted});

  final IconData icon;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: Neon.bg.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: Neon.border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: color),
          const SizedBox(width: 6),
          Text(label, style: TextStyle(fontFamily: Neon.display, fontSize: 12, fontWeight: FontWeight.w600, color: color == Neon.textMuted ? Neon.text : color)),
        ],
      ),
    );
  }
}

class _ReadingIndicator extends StatefulWidget {
  const _ReadingIndicator();

  @override
  State<_ReadingIndicator> createState() => _ReadingIndicatorState();
}

class _ReadingIndicatorState extends State<_ReadingIndicator> {
  static const _steps = ['Reading your sites…', 'Finding what\'s new…', 'Picking what matters…', 'Writing your briefing…'];
  int _i = 0;
  late final Timer _t;

  @override
  void initState() {
    super.initState();
    _t = Timer.periodic(const Duration(seconds: 4), (_) {
      if (mounted) setState(() => _i = (_i + 1) % _steps.length);
    });
  }

  @override
  void dispose() {
    _t.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      decoration: BoxDecoration(
        color: Neon.bg.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Neon.cyan.withValues(alpha: 0.4)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AnimatedSwitcher(
            duration: const Duration(milliseconds: 350),
            child: Text(
              _steps[_i],
              key: ValueKey(_i),
              style: const TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w600, color: Neon.cyan),
            ),
          ),
          const SizedBox(height: 10),
          ClipRRect(borderRadius: BorderRadius.circular(99), child: const LinearProgressIndicator(minHeight: 4)),
        ],
      ),
    );
  }
}

class _StoryCard extends StatelessWidget {
  const _StoryCard({
    super.key,
    required this.story,
    required this.index,
    required this.onOpen,
    required this.onSave,
    required this.onDismiss,
    required this.onAsk,
  });

  final Story story;
  final int index;
  final VoidCallback onOpen;
  final void Function(Story) onSave;
  final void Function(Story) onDismiss;
  final void Function(Story) onAsk;

  @override
  Widget build(BuildContext context) {
    final color = Neon.importanceColor(story.importance);
    final card = GlassCard(
      padding: EdgeInsets.zero,
      onTap: onOpen,
      glow: story.importance == 'must' ? Neon.pink : null,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ClipRRect(
            borderRadius: const BorderRadius.vertical(top: Radius.circular(21)),
            child: Stack(
              children: [
                Hero(tag: 'story-${story.id}', child: NetImage(story.image, height: story.importance == 'fyi' ? 120 : 170, seed: story.title)),
                Positioned.fill(
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [Colors.transparent, Neon.surface.withValues(alpha: 0.95)],
                        stops: const [0.45, 1],
                      ),
                    ),
                  ),
                ),
                Positioned(
                  left: 14,
                  bottom: 12,
                  child: Row(children: [ImportanceBadge(story.importance), const SizedBox(width: 6), Tag(story.topic)]),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(story.title, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontSize: 18.5, height: 1.25)),
                const SizedBox(height: 8),
                Text(story.summary, maxLines: 4, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: Neon.textMuted)),
                if (story.whyItMatters.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                    decoration: BoxDecoration(
                      color: color.withValues(alpha: 0.07),
                      borderRadius: BorderRadius.circular(12),
                      border: Border(left: BorderSide(color: color, width: 3)),
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(Icons.lightbulb_outline_rounded, size: 16, color: color),
                        const SizedBox(width: 8),
                        Expanded(child: Text(story.whyItMatters, style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 13.5))),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 2, 6, 6),
            child: Row(
              children: [
                if (story.sources.isNotEmpty) ...[
                  _SourceAvatar(story.sources.first.name),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      story.sources.length > 1 ? '${story.sources.first.name} +${story.sources.length - 1}' : story.sources.first.name,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ),
                ],
                const Spacer(),
                IconButton(
                  tooltip: 'Ask the AI about this',
                  onPressed: () => onAsk(story),
                  icon: const Icon(Icons.forum_outlined, size: 21),
                ),
                IconButton(
                  tooltip: story.saved ? 'Saved' : 'Save',
                  onPressed: () {
                    HapticFeedback.lightImpact();
                    onSave(story);
                  },
                  icon: AnimatedSwitcher(
                    duration: const Duration(milliseconds: 250),
                    transitionBuilder: (child, a) => ScaleTransition(scale: a, child: child),
                    child: Icon(
                      story.saved ? Icons.bookmark_rounded : Icons.bookmark_outline_rounded,
                      key: ValueKey(story.saved),
                      color: story.saved ? Neon.cyan : null,
                      size: 22,
                    ),
                  ),
                ),
                if (story.sources.isNotEmpty)
                  IconButton(
                    tooltip: 'Open article',
                    onPressed: () => openLink(story.sources.first.url),
                    icon: const Icon(Icons.open_in_new_rounded, size: 20),
                  ),
              ],
            ),
          ),
        ],
      ),
    );

    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: Duration(milliseconds: 380 + (index.clamp(0, 6) * 70)),
      curve: Curves.easeOutCubic,
      builder: (context, t, child) => Opacity(opacity: t, child: Transform.translate(offset: Offset(0, 24 * (1 - t)), child: child)),
      child: Dismissible(
        key: ValueKey('dismiss-${story.id}'),
        direction: DismissDirection.endToStart,
        onDismissed: (_) {
          HapticFeedback.mediumImpact();
          onDismiss(story);
          toast(context, 'Got it, less like this.');
        },
        background: Container(
          alignment: Alignment.centerRight,
          padding: const EdgeInsets.only(right: 28),
          decoration: BoxDecoration(color: Neon.pink.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(22)),
          child: const Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.thumb_down_alt_outlined, color: Neon.pink),
              SizedBox(height: 4),
              Text('Not for me', style: TextStyle(fontFamily: Neon.display, color: Neon.pink, fontWeight: FontWeight.w600)),
            ],
          ),
        ),
        child: card,
      ),
    );
  }
}

class _SourceAvatar extends StatelessWidget {
  const _SourceAvatar(this.name);

  final String name;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 22,
      height: 22,
      alignment: Alignment.center,
      decoration: BoxDecoration(shape: BoxShape.circle, gradient: Neon.accentGradient),
      child: Text(
        name.isEmpty ? '?' : name.characters.first.toUpperCase(),
        style: const TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w700, fontSize: 11, color: Neon.bg),
      ),
    );
  }
}

Future<void> openLink(String url) async {
  final uri = Uri.tryParse(url);
  if (uri == null) return;
  await launchUrl(uri, mode: LaunchMode.externalApplication);
}

class StoryPage extends StatefulWidget {
  const StoryPage({super.key, required this.story, required this.onSave, required this.onAsk});

  final Story story;
  final VoidCallback onSave;
  final VoidCallback onAsk;

  @override
  State<StoryPage> createState() => _StoryPageState();
}

class _StoryPageState extends State<StoryPage> {
  @override
  Widget build(BuildContext context) {
    final story = widget.story;
    final color = Neon.importanceColor(story.importance);
    return Scaffold(
      body: CustomScrollView(
        slivers: [
          SliverAppBar(
            expandedHeight: 300,
            pinned: true,
            backgroundColor: Neon.bg,
            leading: Padding(
              padding: const EdgeInsets.all(8),
              child: IconButton.filled(
                style: IconButton.styleFrom(backgroundColor: Neon.bg.withValues(alpha: 0.6), foregroundColor: Neon.text),
                onPressed: () => Navigator.of(context).pop(),
                icon: const Icon(Icons.arrow_back_rounded),
              ),
            ),
            flexibleSpace: FlexibleSpaceBar(
              background: Stack(
                fit: StackFit.expand,
                children: [
                  Hero(tag: 'story-${story.id}', child: NetImage(story.image, seed: story.title)),
                  const DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [Colors.transparent, Neon.bg],
                        stops: [0.4, 1],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 140),
            sliver: SliverList.list(
              children: [
                Row(children: [ImportanceBadge(story.importance), const SizedBox(width: 8), Tag(story.topic)]),
                const SizedBox(height: 14),
                Text(story.title, style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontSize: 26)),
                const SizedBox(height: 16),
                Text(story.summary, style: Theme.of(context).textTheme.bodyLarge),
                if (story.whyItMatters.isNotEmpty) ...[
                  const SizedBox(height: 22),
                  GlassCard(
                    glow: color,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(Icons.lightbulb_rounded, color: color, size: 18),
                            const SizedBox(width: 8),
                            Text('WHY IT MATTERS TO YOU', style: Theme.of(context).textTheme.labelSmall?.copyWith(color: color)),
                          ],
                        ),
                        const SizedBox(height: 10),
                        Text(story.whyItMatters, style: Theme.of(context).textTheme.bodyLarge),
                      ],
                    ),
                  ),
                ],
                if (story.sources.isNotEmpty) ...[
                  const SectionHeader('Sources'),
                  for (final s in story.sources)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: GlassCard(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                        onTap: () => openLink(s.url),
                        child: Row(
                          children: [
                            _SourceAvatar(s.name),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(s.name, style: Theme.of(context).textTheme.labelLarge),
                                  const SizedBox(height: 2),
                                  Text(s.title, maxLines: 2, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodySmall),
                                ],
                              ),
                            ),
                            const Icon(Icons.open_in_new_rounded, size: 18, color: Neon.textMuted),
                          ],
                        ),
                      ),
                    ),
                ],
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: Row(
            children: [
              SizedBox(
                width: 56,
                height: 52,
                child: OutlinedButton(
                  style: OutlinedButton.styleFrom(padding: EdgeInsets.zero),
                  onPressed: () {
                    HapticFeedback.lightImpact();
                    widget.onSave();
                    setState(() {});
                  },
                  child: Icon(story.saved ? Icons.bookmark_rounded : Icons.bookmark_outline_rounded, color: story.saved ? Neon.cyan : Neon.text),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(child: NeonButton(label: 'Ask the AI about this', icon: Icons.forum_rounded, expand: true, onPressed: widget.onAsk)),
            ],
          ),
        ),
      ),
    );
  }
}

class SourcesSheet extends StatefulWidget {
  const SourcesSheet({super.key, required this.api});

  final ClickerApi api;

  @override
  State<SourcesSheet> createState() => _SourcesSheetState();
}

class _SourcesSheetState extends State<SourcesSheet> {
  List<FeedSource>? _sources;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final list = await widget.api.fetchSources();
      if (mounted) setState(() => _sources = list);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<void> _toggle(FeedSource s, bool enabled) async {
    setState(() => s.enabled = enabled);
    try {
      await widget.api.updateSource(s.id, {'enabled': enabled});
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  Future<void> _remove(FeedSource s) async {
    setState(() => _sources!.remove(s));
    try {
      await widget.api.removeSource(s.id);
      if (mounted) toast(context, 'Stopped following ${s.name}');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
      _load();
    }
  }

  Future<void> _add() async {
    final added = await showModalBottomSheet<FeedSource>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => _AddSourceForm(api: widget.api),
    );
    if (added != null) {
      if (mounted) toast(context, 'Now following ${added.name}');
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.75,
      maxChildSize: 0.95,
      builder: (ctx, scroll) => ListView(
        controller: scroll,
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 32),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, 6),
            child: Row(
              children: [
                Expanded(child: Text('Your sources', style: Theme.of(context).textTheme.titleLarge)),
                FilledButton.icon(
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 40)),
                  onPressed: _add,
                  icon: const Icon(Icons.add_rounded, size: 20),
                  label: const Text('Add'),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, 12),
            child: Text('Pocket PC reads these for you and only reports what\'s new and important. Swipe left to remove.',
                style: Theme.of(context).textTheme.bodySmall),
          ),
          Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: OutlinedButton.icon(
              onPressed: () async {
                final saved = await Navigator.of(context).push<bool>(
                  MaterialPageRoute(builder: (_) => TopicsScreen(api: widget.api)),
                );
                if (saved == true) _load();
              },
              icon: const Icon(Icons.interests_rounded, size: 20),
              label: const Text('Browse by topic (AI, movies, sports…)'),
            ),
          ),
          if (_error != null) Text(_error!, style: const TextStyle(color: Neon.pink)),
          if (_sources == null && _error == null) ...[
            const Skeleton(height: 64),
            const SizedBox(height: 10),
            const Skeleton(height: 64),
          ],
          for (final s in _sources ?? <FeedSource>[])
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Dismissible(
                key: ValueKey(s.id),
                direction: DismissDirection.endToStart,
                onDismissed: (_) => _remove(s),
                background: Container(
                  alignment: Alignment.centerRight,
                  padding: const EdgeInsets.only(right: 22),
                  decoration: BoxDecoration(color: Neon.pink.withValues(alpha: 0.15), borderRadius: BorderRadius.circular(22)),
                  child: const Icon(Icons.delete_outline_rounded, color: Neon.pink),
                ),
                child: GlassCard(
                  padding: const EdgeInsets.fromLTRB(14, 10, 8, 10),
                  child: Row(
                    children: [
                      _SourceAvatar(s.name),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Flexible(child: Text(s.name, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleMedium)),
                                if (s.mode == 'browser') ...[
                                  const SizedBox(width: 6),
                                  const Tag('via Chrome', color: Neon.amber),
                                ],
                              ],
                            ),
                            const SizedBox(height: 2),
                            Text(Uri.tryParse(s.url)?.host ?? s.url, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodySmall),
                            if (s.focus.isNotEmpty)
                              Text('Focus: ${s.focus}', maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodySmall?.copyWith(color: Neon.cyan)),
                          ],
                        ),
                      ),
                      Switch(value: s.enabled, onChanged: (v) => _toggle(s, v)),
                    ],
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _AddSourceForm extends StatefulWidget {
  const _AddSourceForm({required this.api});

  final ClickerApi api;

  @override
  State<_AddSourceForm> createState() => _AddSourceFormState();
}

class _AddSourceFormState extends State<_AddSourceForm> {
  final _url = TextEditingController();
  final _name = TextEditingController();
  final _focus = TextEditingController();
  bool _browser = false;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _url.dispose();
    _name.dispose();
    _focus.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    var url = _url.text.trim();
    if (url.isEmpty) return;
    if (!url.startsWith('http')) url = 'https://$url';
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final s = await widget.api.addSource(url: url, name: _name.text.trim(), focus: _focus.text.trim(), browser: _browser);
      if (mounted) Navigator.of(context).pop(s);
    } catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = errorText(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(context).viewInsets.bottom + 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Follow a website', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 16),
          TextField(
            controller: _url,
            autofocus: true,
            keyboardType: TextInputType.url,
            decoration: const InputDecoration(labelText: 'Website or feed address', hintText: 'openai.com/news', prefixIcon: Icon(Icons.link_rounded)),
          ),
          const SizedBox(height: 12),
          TextField(controller: _name, decoration: const InputDecoration(labelText: 'Name (optional)', prefixIcon: Icon(Icons.label_outline_rounded))),
          const SizedBox(height: 12),
          TextField(
            controller: _focus,
            decoration: const InputDecoration(labelText: 'What do you care about here? (optional)', hintText: 'e.g. new model releases', prefixIcon: Icon(Icons.center_focus_strong_outlined)),
          ),
          const SizedBox(height: 8),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _browser,
            onChanged: (v) => setState(() => _browser = v),
            title: const Text('Needs my login'),
            subtitle: const Text('Read it in your own Chrome on the PC (for private pages like dashboards).', style: TextStyle(color: Neon.textMuted, fontSize: 12.5)),
          ),
          if (_error != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(_error!, style: const TextStyle(color: Neon.pink))),
          const SizedBox(height: 8),
          NeonButton(label: 'Follow', icon: Icons.add_rounded, expand: true, loading: _saving, onPressed: _save),
        ],
      ),
    );
  }
}
