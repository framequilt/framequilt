import {
  Award,
  ChevronDown,
  ChevronRight,
  Circle,
  CopyPlus,
  Eye,
  EyeOff,
  Folder,
  Group,
  Image,
  Layers,
  Lock,
  LockOpen,
  Shapes,
  Smartphone,
  Square,
  Trash2,
  TriangleAlert,
  Type,
  Ungroup,
  type LucideIcon,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatParts } from '../shared/locales/format';
import type { Id, Layer } from '../shared/model/types';
import { announce } from './announce';
import { canAct, type LayerAction } from './canvas/actions';
import { ContextMenu, type MenuItem } from './canvas/ContextMenu';
import { leftFrom, startEdge } from './direction';
import { useEditorState, useEditorStore } from './editor';
import { EmptyState } from './EmptyState';
import { focusAfterRemoval } from './focus-after-removal';
import { announcePosition, runLayerAction } from './layer-actions';
import { saveElement, saveMenuItem } from './my-elements';
import { dropIndex, groupChoices, keyMove, outOfGroup, treeDrop, treeRows, type KeyMove, type TreeDrop, type TreeRow } from './layer-tree';
import { followPointer } from './pointer';
import { parentOf, rootsOf } from './state/tree';
import { unavailableWhen } from './unavailable';

type DropMark = 'above' | 'below' | 'into';
type Menu = { at: { x: number; y: number }; kind: 'layer' | 'slides' | 'groups' };

// CSS px the pointer must travel before a press on a row becomes a drag.
const dragSlop = 4;

const kindIcon = (layer: Layer): LucideIcon => {
  switch (layer.type) {
    case 'text':
      return Type;
    case 'shape':
      return layer.kind === 'ellipse' ? Circle : Square;
    case 'image':
      return Image;
    case 'device':
      return Smartphone;
    case 'badge':
      return Award;
    case 'element':
      return Shapes;
    case 'group':
      return Folder;
  }
};

export type RowProps = {
  row: TreeRow;
  /** Shown instead of the layer name, which stays in the accessible name. */
  label?: string;
  /** A problem with the layer, shown as a mark at the end of the row and read with its name. */
  warning?: string;
  selected: boolean;
  focused: boolean;
  renaming: boolean;
  drop: DropMark | null;
  onRowPointerDown: (row: TreeRow, event: PointerEvent<HTMLDivElement>) => void;
  onRowClick: (row: TreeRow, event: MouseEvent<HTMLDivElement>) => void;
  onRowMenu: (row: TreeRow, event: MouseEvent<HTMLDivElement>) => void;
  onToggle: (row: TreeRow, flag: 'hidden' | 'locked') => void;
  onExpand: (row: TreeRow) => void;
  onRename: (row: TreeRow, name: string | null) => void;
  onStartRename: (row: TreeRow) => void;
};

export const LayerRow = memo(function LayerRow({ row, label, warning, selected, focused, renaming, drop, onRowPointerDown, onRowClick, onRowMenu, onToggle, onExpand, onRename, onStartRename }: RowProps) {
  const { t, i18n } = useTranslation();
  const { layer } = row;
  const Icon = kindIcon(layer);
  const Chevron = row.expanded ? ChevronDown : ChevronRight;
  const kind = t(`layer.kind.${layer.type}`);
  const states = [layer.hidden ? t('layers.state.hidden') : '', layer.locked ? t('layers.state.locked') : ''].filter(Boolean);
  return (
    <div
      role="treeitem"
      id={`layer-row-${layer.id}`}
      data-layer-id={layer.id}
      className="layer-row"
      aria-level={row.depth + 1}
      aria-setsize={row.setSize}
      aria-posinset={row.posInSet}
      aria-selected={selected}
      aria-expanded={row.expanded}
      aria-label={formatParts([label ?? layer.name, ...(label === undefined ? [] : [layer.name]), kind, ...states, ...(warning === undefined ? [] : [warning])], i18n.language)}
      tabIndex={focused ? 0 : -1}
      data-drop={drop ?? undefined}
      data-hidden={layer.hidden ? 'true' : undefined}
      style={{ paddingInlineStart: 4 + row.depth * 16 }}
      onPointerDown={(event) => {
        onRowPointerDown(row, event);
      }}
      onClick={(event) => {
        onRowClick(row, event);
      }}
      onDoubleClick={() => {
        onStartRename(row);
      }}
      onContextMenu={(event) => {
        onRowMenu(row, event);
      }}
    >
      <span
        className="layer-chevron"
        aria-hidden="true"
        onClick={(event) => {
          event.stopPropagation();
          onExpand(row);
        }}
      >
        {row.expanded !== undefined && <Chevron size={14} strokeWidth={2} />}
      </span>
      <Icon className="layer-kind" size={14} strokeWidth={1.75} aria-hidden="true" />
      {renaming ? (
        <input
          className="layer-rename"
          aria-label={t('layers.renameLabel', { name: layer.name })}
          defaultValue={layer.name}
          maxLength={200}
          // Focus moves into the field as it appears, so typing replaces the name at once.
          autoFocus
          onFocus={(event) => {
            event.target.select();
          }}
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter') onRename(row, event.currentTarget.value);
            if (event.key === 'Escape') onRename(row, null);
          }}
          onBlur={(event) => {
            onRename(row, event.currentTarget.value);
          }}
        />
      ) : (
        <span className="layer-name" title={label ?? layer.name}>
          {label ?? layer.name}
        </span>
      )}
      {warning !== undefined && (
        <span className="layer-warning" title={warning}>
          <TriangleAlert size={14} strokeWidth={2} aria-hidden="true" />
        </span>
      )}
      {(['hidden', 'locked'] as const).map((flag) => {
        const on = layer[flag];
        const FlagIcon = flag === 'hidden' ? (on ? EyeOff : Eye) : on ? Lock : LockOpen;
        const action = flag === 'hidden' ? (on ? 'layers.show' : 'layers.hide') : on ? 'layers.unlock' : 'layers.lock';
        return (
          <button
            key={flag}
            type="button"
            tabIndex={-1}
            className="layer-toggle"
            data-on={on ? 'true' : undefined}
            aria-label={t(action, { name: layer.name })}
            title={t(action, { name: layer.name })}
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(row, flag);
            }}
          >
            <FlagIcon size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
});

export const LayersPanel = () => {
  const { t } = useTranslation();
  const store = useEditorStore();
  const state = useEditorState();
  const { project, slideId, selection, sizeGroupId } = state;
  const slide = project.slides.find((candidate) => candidate.id === slideId);
  const layers = useMemo(() => slide?.layers ?? [], [slide]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<Id>>(new Set());
  const rows = useMemo(() => treeRows(layers, collapsed), [layers, collapsed]);
  const [focusId, setFocusId] = useState<Id | null>(null);
  const [renaming, setRenamingState] = useState<Id | null>(null);
  const renamingRef = useRef<Id | null>(null);
  const setRenaming = useCallback((id: Id | null) => {
    renamingRef.current = id;
    setRenamingState(id);
  }, []);
  const [dropAt, setDropAt] = useState<{ id: Id; mark: DropMark } | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const copyTo = useRef<HTMLButtonElement>(null);
  const anchor = useRef<Id | null>(null);
  const drag = useRef<{ pointerId: number; y: number; started: boolean; moving: Id[]; drop: TreeDrop | null } | null>(null);
  const stopFollowing = useRef<(() => void) | null>(null);
  const live = useRef({ rows, layers });
  live.current = { rows, layers };

  const selected = useMemo(() => new Set(selection), [selection]);
  // The roving tab stop: the focused row if it still shows, else the first selected row, else the top row.
  const tabStop = rows.find((row) => row.layer.id === focusId)?.layer.id ?? rows.find((row) => selected.has(row.layer.id))?.layer.id ?? rows[0]?.layer.id ?? null;

  const focusRow = useCallback((id: Id | null) => {
    setFocusId(id);
    if (id === null) return;
    // Focus moves at once so the next key press starts from this row; a row not drawn yet gets it after the next frame.
    const node = document.getElementById(`layer-row-${id}`);
    if (node) node.focus();
    else requestAnimationFrame(() => document.getElementById(`layer-row-${id}`)?.focus());
  }, []);

  const select = useCallback(
    (row: TreeRow, mode: 'only' | 'toggle' | 'range') => {
      const id = row.layer.id;
      if (mode === 'toggle') store.dispatch({ type: 'toggleSelection', layerId: id });
      else if (mode === 'range' && anchor.current !== null) {
        const order = live.current.rows.map((candidate) => candidate.layer.id);
        const [from, to] = [order.indexOf(anchor.current), order.indexOf(id)].sort((a, b) => a - b);
        if (from !== undefined && to !== undefined && from >= 0) {
          store.dispatch({ type: 'select', layerIds: order.slice(from, to + 1) });
          return;
        }
      }
      if (mode !== 'toggle') store.dispatch({ type: 'select', layerIds: [id] });
      anchor.current = id;
    },
    [store],
  );

  const act = useCallback(
    (action: LayerAction) => {
      runLayerAction(store, action, t);
    },
    [store, t],
  );

  // Toggles act on the row's layer, or on the whole selection when the row is part of it.
  const targetsFor = useCallback((row: TreeRow): Id[] => (store.getState().selection.includes(row.layer.id) ? store.getState().selection : [row.layer.id]), [store]);

  const onToggle = useCallback(
    (row: TreeRow, flag: 'hidden' | 'locked') => {
      store.dispatch({ type: 'setLayerProps', layerIds: targetsFor(row), patch: { [flag]: !row.layer[flag] } });
    },
    [store, targetsFor],
  );

  const onExpand = useCallback((row: TreeRow) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(row.layer.id)) next.delete(row.layer.id);
      else next.add(row.layer.id);
      return next;
    });
  }, []);

  const onStartRename = useCallback(
    (row: TreeRow) => {
      setRenaming(row.layer.id);
    },
    [setRenaming],
  );

  // Enter, Escape and the blur that follows them all end the rename; only the first one counts.
  const onRename = useCallback(
    (row: TreeRow, name: string | null) => {
      if (renamingRef.current !== row.layer.id) return;
      setRenaming(null);
      const trimmed = name?.trim() ?? '';
      if (trimmed !== '' && trimmed !== row.layer.name) {
        store.dispatch({ type: 'setLayerProps', layerIds: [row.layer.id], patch: { name: trimmed }, label: 'history.renameLayer' });
      }
      focusRow(row.layer.id);
    },
    [store, focusRow, setRenaming],
  );

  const onRowClick = useCallback(
    (row: TreeRow, event: MouseEvent<HTMLDivElement>) => {
      if (drag.current?.started) return;
      setFocusId(row.layer.id);
      select(row, event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : 'only');
    },
    [select],
  );

  const onRowMenu = useCallback(
    (row: TreeRow, event: MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (!store.getState().selection.includes(row.layer.id)) select(row, 'only');
      setFocusId(row.layer.id);
      setMenu({ at: { x: event.clientX, y: event.clientY }, kind: 'layer' });
    },
    [store, select],
  );

  const dropFor = (event: { clientY: number }, moving: Id[]): { drop: TreeDrop; id: Id; mark: DropMark } | null => {
    for (const row of live.current.rows) {
      const node = document.getElementById(`layer-row-${row.layer.id}`);
      const box = node?.getBoundingClientRect();
      if (!box || event.clientY < box.top || event.clientY >= box.bottom) continue;
      const drop = treeDrop(live.current.layers, row, (event.clientY - box.top) / box.height, moving);
      if (!drop) return null;
      return { drop, id: row.layer.id, mark: drop.anchor === null ? 'into' : drop.above ? 'above' : 'below' };
    }
    return null;
  };

  const onRowPointerDown = useCallback(
    (row: TreeRow, event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const current = store.getState();
      const moving = current.selection.includes(row.layer.id) ? rootsOf(live.current.layers, current.selection) : [row.layer.id];
      drag.current = { pointerId: event.pointerId, y: event.clientY, started: false, moving, drop: null };
      stopFollowing.current?.();
      stopFollowing.current = followPointer(event, {
        move: (moved) => {
          rowDrag.current.move(moved);
        },
        end: (ended, released) => {
          stopFollowing.current = null;
          rowDrag.current.end(ended, released);
        },
      });
    },
    [store],
  );

  const moveTo = (moving: readonly Id[], first: TreeDrop): void => {
    const gestureId = crypto.randomUUID();
    const layersOf = (): Layer[] => store.getState().project.slides.find((candidate) => candidate.id === slideId)?.layers ?? [];
    const [only] = moving;
    const before = only === undefined ? undefined : parentOf(layersOf(), only);
    let drop = first;
    // Bottom first, each placed just above the one before, so the dragged layers keep their own order.
    for (const layerId of moving) {
      store.dispatch({ type: 'moveLayer', layerId, parentId: drop.parentId, index: dropIndex(layersOf(), layerId, drop), gestureId });
      drop = { parentId: drop.parentId, anchor: layerId, above: true };
    }
    if (moving.length !== 1 || only === undefined) {
      announce(t('announce.layersMoved', { count: moving.length }));
      return;
    }
    const after = parentOf(layersOf(), only);
    const name = layersOf().find((layer) => layer.id === only)?.name ?? '';
    if (after && after.id !== before?.id) announce(t('announce.layerMovedInto', { name, group: after.name }));
    else if (before && before.id !== after?.id) announce(t('announce.layerMovedOut', { name, group: before.name }));
    else announcePosition(store.getState(), only, t);
  };

  const moveByKey = (layerId: Id, direction: KeyMove): void => {
    const drop = keyMove(live.current.layers, collapsed, layerId, direction);
    if (drop) moveTo([layerId], drop);
    focusRow(layerId);
  };

  const onPointerMove = (event: globalThis.PointerEvent): void => {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    if (!current.started && Math.abs(event.clientY - current.y) < dragSlop) return;
    // Captured only once the drag starts, so a plain click still lands on its row.
    if (!current.started) tree.current?.setPointerCapture(event.pointerId);
    current.started = true;
    const found = dropFor(event, current.moving);
    current.drop = found?.drop ?? null;
    setDropAt(found && { id: found.id, mark: found.mark });
  };

  const endDrag = (event: globalThis.PointerEvent, commit: boolean): void => {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    if (tree.current?.hasPointerCapture(event.pointerId)) tree.current.releasePointerCapture(event.pointerId);
    setDropAt(null);
    if (commit && current.started && current.drop) moveTo(current.moving, current.drop);
    // The click that ends a drag must not also select; it fires after pointerup, so the flag goes on the next task.
    setTimeout(() => {
      if (drag.current === current) drag.current = null;
    });
    if (!current.started) drag.current = null;
  };

  // The window listeners outlive the render that added them, so they call the latest handlers.
  const rowDrag = useRef({ move: onPointerMove, end: endDrag });
  rowDrag.current = { move: onPointerMove, end: endDrag };
  useEffect(
    () => () => {
      stopFollowing.current?.();
    },
    [],
  );

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || !drag.current?.started) return;
      event.preventDefault();
      event.stopPropagation();
      drag.current = null;
      stopFollowing.current?.();
      stopFollowing.current = null;
      setDropAt(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget && !(event.target instanceof HTMLElement && event.target.getAttribute('role') === 'treeitem')) return;
    const focused = event.target instanceof HTMLElement ? event.target.id.replace(/^layer-row-/, '') : '';
    const index = rows.findIndex((row) => row.layer.id === (rows.some((candidate) => candidate.layer.id === focused) ? focused : tabStop));
    const row = rows[index];
    if (!row) return;
    const id = row.layer.id;
    const command = event.metaKey || event.ctrlKey;
    const go = (next: TreeRow | undefined, extend = false): void => {
      if (!next) return;
      // Shift extends from the anchor, so turning back shrinks the selection.
      if (extend) {
        if (anchor.current === null || !rows.some((candidate) => candidate.layer.id === anchor.current)) anchor.current = id;
        select(next, 'range');
      }
      focusRow(next.layer.id);
    };
    const handled = ((): boolean => {
      const keyMoves: Partial<Record<string, KeyMove>> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'out', ArrowRight: 'in' };
      const direction = event.altKey ? keyMoves[event.key] : undefined;
      if (direction) {
        moveByKey(id, direction);
        return true;
      }
      if (event.altKey) return false;
      switch (event.key) {
        case 'ArrowDown':
          go(rows[index + 1], event.shiftKey);
          return true;
        case 'ArrowUp':
          go(rows[index - 1], event.shiftKey);
          return true;
        case 'Home':
          go(rows[0]);
          return true;
        case 'End':
          go(rows.at(-1));
          return true;
        case 'ArrowRight':
          if (row.expanded === false) onExpand(row);
          else if (row.expanded) go(rows[index + 1]);
          return true;
        case 'ArrowLeft':
          if (row.expanded) onExpand(row);
          else go(rows.find((candidate) => candidate.layer.id === row.parentId));
          return true;
        case ' ':
        case 'Enter':
          select(row, event.shiftKey ? 'range' : command ? 'toggle' : 'only');
          return true;
        case 'F2':
          setRenaming(id);
          return true;
        case 'Delete':
        case 'Backspace': {
          if (command || event.shiftKey) return false;
          if (!store.getState().selection.includes(id)) select(row, 'only');
          focusAfterRemoval(() => {
            act('delete');
          }, document.getElementById(`layer-row-${id}`));
          return true;
        }
        case 'ContextMenu':
        case 'F10': {
          if (event.key === 'F10' && !event.shiftKey) return false;
          if (!store.getState().selection.includes(id)) select(row, 'only');
          const box = event.currentTarget.querySelector(`#layer-row-${CSS.escape(id)}`)?.getBoundingClientRect();
          // 24 px into the row, from whichever side it starts on.
          setMenu({ at: { x: box ? leftFrom(startEdge(box) + 24, 48) : 0, y: box?.bottom ?? 0 }, kind: 'layer' });
          return true;
        }
        default:
          return false;
      }
    })();
    if (handled) event.preventDefault();
  };

  const otherSlides = project.slides.filter((candidate) => candidate.groupId === sizeGroupId && candidate.id !== slideId);
  const flags = (flag: 'hidden' | 'locked'): boolean => selection.length > 0 && layers.filter((layer) => selected.has(layer.id)).every((layer) => layer[flag]);
  const openSlidesMenu = (at: { x: number; y: number }): void => {
    setMenu({ at, kind: 'slides' });
  };
  const closeMenu = (): void => {
    setMenu(null);
    if (tabStop !== null) focusRow(tabStop);
  };

  const roots = rootsOf(layers, selection);
  const layerMenu: MenuItem[] = [
    { id: 'rename', label: t('layers.menu.rename'), disabled: selection.length !== 1 },
    { id: 'hide', label: t(flags('hidden') ? 'contextMenu.unhide' : 'contextMenu.hide'), disabled: !canAct(state, 'hide') },
    { id: 'lock', label: t(flags('locked') ? 'contextMenu.unlock' : 'contextMenu.lock'), disabled: !canAct(state, 'lock') },
    { id: 'duplicate', label: t('contextMenu.duplicate'), disabled: !canAct(state, 'duplicate'), separatorBefore: true },
    { id: 'copyTo', label: t('layers.copyToSlide'), disabled: selection.length === 0 || otherSlides.length === 0 },
    saveMenuItem(state, t),
    { id: 'moveInto', label: t('layers.menu.moveInto'), disabled: selection.length === 0 || groupChoices(layers, roots).length === 0, separatorBefore: true },
    { id: 'moveOut', label: t('layers.menu.moveOut'), disabled: outOfGroup(layers, roots) === null },
    { id: 'group', label: t('contextMenu.group'), disabled: !canAct(state, 'group'), separatorBefore: true },
    { id: 'ungroup', label: t('contextMenu.ungroup'), disabled: !canAct(state, 'ungroup') },
    { id: 'delete', label: t('contextMenu.delete'), disabled: !canAct(state, 'delete'), separatorBefore: true },
  ];

  const slideNumber = project.slides.filter((candidate) => candidate.groupId === sizeGroupId).findIndex((candidate) => candidate.id === slideId) + 1;
  const toolbarAct = (action: LayerAction) =>
    unavailableWhen(!canAct(state, action), () => {
      act(action);
    });
  // Delete hands the focus to the list; the row in the place of the deleted one takes it.
  const toolbarDelete = (): void => {
    const row = selected.has(tabStop ?? '') ? tabStop : (rows.find((candidate) => selected.has(candidate.layer.id))?.layer.id ?? tabStop);
    focusAfterRemoval(
      () => {
        act('delete');
      },
      row === null ? null : document.getElementById(`layer-row-${row}`),
    );
  };

  return (
    <div className="layers-panel">
      <div className="layers-toolbar" role="toolbar" aria-label={t('layers.toolbar')}>
        <button type="button" className="instrument-button" aria-label={t('contextMenu.group')} title={t('contextMenu.group')} {...toolbarAct('group')}>
          <Group size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button type="button" className="instrument-button" aria-label={t('contextMenu.ungroup')} title={t('contextMenu.ungroup')} {...toolbarAct('ungroup')}>
          <Ungroup size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="instrument-button"
          aria-label={t('layers.copyToSlide')}
          title={t('layers.copyToSlide')}
          aria-haspopup="menu"
          ref={copyTo}
          {...unavailableWhen(selection.length === 0 || otherSlides.length === 0, () => {
            const box = copyTo.current?.getBoundingClientRect();
            if (box) openSlidesMenu({ x: startEdge(box), y: box.bottom + 4 });
          })}
        >
          <CopyPlus size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button type="button" className="instrument-button" aria-label={t('contextMenu.delete')} title={t('contextMenu.delete')} {...unavailableWhen(!canAct(state, 'delete'), toolbarDelete)}>
          <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={Layers} title={t('section.layers.emptyTitle')} body={t('section.layers.emptyBody')} />
      ) : (
        <div
          ref={tree}
          className="layer-tree"
          role="tree"
          aria-label={t('layers.treeLabel', { number: slideNumber })}
          aria-multiselectable="true"
          onKeyDown={onKeyDown}
          // Focus also arrives from a removal, and the tab stop goes with it.
          onFocus={(event) => {
            if (event.target.role === 'treeitem') setFocusId(event.target.dataset['layerId'] ?? null);
          }}
        >
          {rows.map((row) => (
            <LayerRow
              key={row.layer.id}
              row={row}
              selected={selected.has(row.layer.id)}
              focused={row.layer.id === tabStop}
              renaming={row.layer.id === renaming}
              drop={dropAt?.id === row.layer.id ? dropAt.mark : null}
              onRowPointerDown={onRowPointerDown}
              onRowClick={onRowClick}
              onRowMenu={onRowMenu}
              onToggle={onToggle}
              onExpand={onExpand}
              onRename={onRename}
              onStartRename={onStartRename}
            />
          ))}
        </div>
      )}
      {menu?.kind === 'layer' && (
        <ContextMenu
          label={t('contextMenu.layer')}
          at={menu.at}
          items={layerMenu}
          onSelect={(id) => {
            const focused = rows.find((row) => row.layer.id === tabStop);
            if (id === 'saveElement') {
              closeMenu();
              void saveElement(store, t);
              return;
            }
            if (id === 'copyTo') {
              openSlidesMenu(menu.at);
              return;
            }
            if (id === 'moveInto') {
              setMenu({ at: menu.at, kind: 'groups' });
              return;
            }
            const out = outOfGroup(layers, roots);
            if (id === 'moveOut' && out) {
              moveTo(roots, out);
              closeMenu();
              return;
            }
            if (id === 'rename' && focused) {
              setMenu(null);
              setRenaming(focused.layer.id);
              return;
            }
            focusAfterRemoval(
              () => {
                setMenu(null);
                act(id as LayerAction);
              },
              tabStop === null ? null : document.getElementById(`layer-row-${tabStop}`),
            );
          }}
          onClose={closeMenu}
        />
      )}
      {menu?.kind === 'groups' && (
        <ContextMenu
          label={t('layers.menu.moveInto')}
          at={menu.at}
          items={groupChoices(layers, roots).map((group) => ({ id: group.id, label: group.name }))}
          onSelect={(id) => {
            moveTo(roots, { parentId: id, anchor: null, above: true });
            closeMenu();
          }}
          onClose={closeMenu}
        />
      )}
      {menu?.kind === 'slides' && (
        <ContextMenu
          label={t('layers.copyToSlide')}
          at={menu.at}
          items={otherSlides.map((candidate) => ({ id: candidate.id, label: candidate.name }))}
          onSelect={(id) => {
            const target = otherSlides.find((candidate) => candidate.id === id);
            store.dispatch({ type: 'copyLayersToSlide', layerIds: store.getState().selection, slideId: id });
            announce(t('announce.copiedToSlide', { name: target?.name ?? '' }));
            closeMenu();
          }}
          onClose={closeMenu}
        />
      )}
    </div>
  );
};
