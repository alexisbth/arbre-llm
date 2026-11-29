// The tree drawn inside the assistant (MCP Apps: an HTML page the assistant shows in a frame).
// Two layouts, chosen from the display mode the assistant reports:
// - "fullscreen" (side panel next to the chat on a computer, whole screen on a phone): the map, with pan, zoom and
//   "Fit", then the thread from the start to the current box, as in the Ramifai app;
// - "inline" (in the conversation): a card with the whole tree fitted to its width, the current box,
//   and an "Open the tree" button that moves the page to the side panel or full screen.
// Tapping a box marks it "Next question here" (tool pick_box): the next box added goes under it, whatever box the
// assistant chose; the assistant is told too, when it accepts context from the page. A banner always says which
// mode is on: "Next question here: <box>" with Cancel, or "Auto: Claude picks where each question goes".
// How it gets the tree: the assistant gives the page the tool's result ({ tree }); the page then calls
// get_tree_view, which only pages can call, so the whole tree is not sent to the model again. It asks again every
// few seconds while it is shown, so new boxes appear as the conversation goes on.
// Deleting (side panel or full screen only): with a box tapped, "Delete" (tap twice) puts it and the boxes under it in the
// trash; "Trash" lists what can be restored (boxes of this tree, deleted trees) and deletes the whole tree. Every
// deletion shows an "Undo". Things stay 30 days in the trash. Only the user can do this: the assistant has no such tool.
// Colours, font and radii come from the assistant's style variables, so the page looks like the chat around it.
// Language: 13 languages (see STR), chosen with the selector in the header, else the language the assistant reports, else the
// browser's, else English; Arabic and Urdu are written right to left (the tree itself stays left to right).
// Messages: JSON-RPC 2.0 through window.postMessage. One self-contained file, text inserted with textContent.
export const VIEW_HTML = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root {
  color-scheme: light dark;
  --bg: var(--color-background-primary, light-dark(#ffffff, #30302e));
  --bg2: var(--color-background-secondary, light-dark(#f5f4ed, #262624));
  --ink: var(--color-text-primary, light-dark(#141413, #faf9f5));
  --ink2: var(--color-text-secondary, light-dark(#3d3d3a, #c2c0b6));
  --ink3: var(--color-text-tertiary, light-dark(#73726c, #9c9a92));
  --line: var(--color-border-secondary, light-dark(rgb(31 30 29 / .3), rgb(222 220 209 / .3)));
  --inv: var(--color-background-inverse, light-dark(#141413, #faf9f5));
  --inv-ink: var(--color-text-inverse, light-dark(#ffffff, #141413));
  --danger: var(--color-text-danger, light-dark(#b3261e, #f2b8b5));
  --acc: #ffd84a; --acc-ink: #141413;                       /* Ramifai's yellow: "Next question here" */
  --radius: var(--border-radius-xl, 12px);
  --safe-top: 0px; --safe-right: 0px; --safe-bottom: 0px; --safe-left: 0px;
}
* { box-sizing: border-box }
html, body { margin: 0; background: transparent; color: var(--ink);
  font-family: var(--font-sans, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: var(--font-text-md-size, 16px); line-height: var(--font-text-md-line-height, 1.4) }
#app { display: flex; flex-direction: column;
  padding: calc(var(--safe-top) + 12px) calc(var(--safe-right) + 14px) calc(var(--safe-bottom) + 12px) calc(var(--safe-left) + 14px) }
.full #app { height: var(--full-height, 100vh) }
header { display: flex; align-items: center; gap: 8px; min-height: 44px }
.titles { flex: 1; min-width: 0 }
h1 { margin: 0; font-size: var(--font-heading-md-size, 16px); font-weight: var(--font-weight-semibold, 600);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
#count { margin: 0; font-size: var(--font-text-sm-size, 14px); color: var(--ink3) }
#error { margin: 4px 0 0; font-size: var(--font-text-sm-size, 14px); color: var(--danger) }
button { min-height: 44px; padding: 0 16px; border: var(--border-width-regular, 1px) solid var(--line); border-radius: var(--border-radius-full, 9999px);
  background: var(--bg); color: var(--ink); font: inherit; font-size: var(--font-text-sm-size, 14px); font-weight: var(--font-weight-medium, 500); cursor: pointer }
button.primary { background: var(--inv); color: var(--inv-ink); border-color: var(--inv) }
button:focus-visible, .box:focus-visible { outline: 2px solid var(--color-ring-primary, var(--ink)); outline-offset: 2px }
/* The mode banner: always visible, loud when a box is tapped */
#banner { display: flex; align-items: center; gap: 10px; margin: 6px 0 2px; padding: 8px 8px 8px 14px; min-height: 52px;
  border-radius: var(--radius); font-size: var(--font-text-sm-size, 14px) }
#banner.auto { background: var(--bg2); color: var(--ink2) }
#banner.picked { background: var(--acc); color: var(--acc-ink); font-size: var(--font-text-md-size, 16px); font-weight: 700;
  box-shadow: inset 0 0 0 2px var(--acc-ink) }
#banner .text { flex: 1; min-width: 0 }
#banner .where { display: block; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
#banner button { flex: none; background: var(--acc-ink); color: var(--acc); border-color: var(--acc-ink); font-weight: 700 }
#map { position: relative; margin: 8px 0; border-radius: var(--radius); background: var(--bg2); overflow: hidden }
.full #map { flex: 1 1 auto; min-height: 120px; touch-action: none; cursor: grab }
svg { display: block; width: 100%; height: 100% }
#map { direction: ltr }   /* the tree is drawn left to right in every language */
select { min-height: 44px; max-width: 9em; padding: 0 8px; border: var(--border-width-regular, 1px) solid var(--line); border-radius: var(--border-radius-full, 9999px);
  background: var(--bg); color: var(--ink); font: inherit; font-size: var(--font-text-sm-size, 14px); cursor: pointer }
.link { fill: none; stroke: var(--line); stroke-width: 3; stroke-linecap: round }
.link.on { stroke: var(--ink); stroke-width: 4 }
.arrow { fill: var(--line) } .arrow-on { fill: var(--ink) }
.box { cursor: pointer }
.box rect { fill: var(--bg); stroke: var(--line); stroke-width: 1.5 }
.box text { font-size: 14px; font-weight: 600; fill: var(--ink); pointer-events: none }
.box.on rect { stroke: var(--ink); stroke-width: 2.5 }
.box.root rect { fill: var(--inv); stroke: var(--inv) } .box.root text { fill: var(--inv-ink) }
.box.picked rect.body { fill: var(--acc); stroke: var(--acc-ink); stroke-width: 3 } .box.picked text { fill: var(--acc-ink); font-weight: 800 }
.halo { fill: none; stroke: var(--acc); stroke-width: 6; transform-box: fill-box; transform-origin: center;
  animation: halo 1.6s ease-out infinite; pointer-events: none }
@keyframes halo { from { transform: scale(1); opacity: .95 } to { transform: scale(1.18, 1.6); opacity: 0 } }
.flag rect { fill: var(--acc-ink) } .flag text { fill: var(--acc); font-size: 13px; font-weight: 800 } .flag path { fill: var(--acc-ink) }
@media (prefers-reduced-motion: reduce) { .halo { animation: none; opacity: .8 } }
#thread { overflow: visible }
.full #thread { flex: 0 1 auto; max-height: 40%; overflow-y: auto; -webkit-overflow-scrolling: touch }
.exchange { margin: 0 0 8px; padding: 10px 12px; border-radius: var(--radius); background: var(--bg2); border-inline-start: 4px solid var(--line) }
.exchange.current { border-inline-start-color: var(--ink) }
.kw { margin: 0; font-size: var(--font-text-sm-size, 14px); font-weight: var(--font-weight-semibold, 600); color: var(--ink3) }
.q { margin: 4px 0; font-weight: var(--font-weight-semibold, 600) }
.a { margin: 0; white-space: pre-wrap; color: var(--ink2) }
.inline .a { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden }
.down { margin: -4px 0 4px; text-align: center; color: var(--ink3) }
.actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px }
.kw, .q, .a, h1, #banner .where { unicode-bidi: plaintext }
.skeleton { height: 160px; border-radius: var(--radius); background: var(--bg2) }
#banner button.del { background: transparent; color: var(--acc-ink) }
#toast { display: flex; align-items: center; gap: 10px; margin: 6px 0 2px; padding: 8px 8px 8px 14px; min-height: 52px;
  border-radius: var(--radius); background: var(--inv); color: var(--inv-ink); font-size: var(--font-text-sm-size, 14px) }
#toast .text { flex: 1; min-width: 0 }
#trash { margin: 6px 0 2px; padding: 10px 12px; border-radius: var(--radius); background: var(--bg2) }
.full #trash { flex: 0 1 auto; max-height: 40%; overflow-y: auto }
#trash h2 { margin: 6px 0 2px; font-size: var(--font-text-sm-size, 14px); font-weight: var(--font-weight-semibold, 600); color: var(--ink3) }
#trash .row { display: flex; align-items: center; gap: 8px; min-height: 48px }
#trash .row span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
#trash .none { margin: 0 0 4px; color: var(--ink3) }
#trash .foot { display: flex; justify-content: space-between; gap: 8px; margin-top: 8px }
button.danger { color: var(--danger) }
.gone { margin: 0; padding: 24px 14px; text-align: center; color: var(--ink3) }
[hidden] { display: none !important }
</style>
</head>
<body class="inline">
<div id="app">
  <header>
    <div class="titles"><h1 id="title">Ramifai</h1><p id="count"></p></div>
    <select id="lang" aria-label="Language"></select>
    <button id="trashBtn" type="button" hidden>Trash</button>
    <button id="fit" type="button" hidden>Fit</button>
  </header>
  <div id="banner" class="auto" role="status" aria-live="polite" hidden>
    <span class="text"></span><button id="del" class="del" type="button" hidden>Delete</button><button id="cancel" type="button" hidden>Cancel</button>
  </div>
  <p id="error" hidden></p>
  <div id="toast" role="status" aria-live="polite" hidden><span class="text"></span><button id="undo" type="button">Undo</button></div>
  <section id="trash" hidden></section>
  <div id="map"><div class="skeleton" id="skeleton"></div></div>
  <section id="thread"></section>
  <div class="actions"><button id="expand" class="primary" type="button" hidden>Open the tree</button></div>
</div>
<script>
(function () {
  var PROTOCOL = '2026-01-26';                 // MCP Apps version this page speaks
  var ROOT = 'root', GAP_X = 170, GAP_Y = 96, W = 150, H = 40, ARROW_GAP = 7, KEYWORD_LENGTH = 15;
  var FLAG_W = 150, FLAG_H = 24, FLAG_GAP = 10, FLAG_TIP = 6;   // the "Next question here" flag above the tapped box
  var INLINE_MAP_MAX = 240;                    // px: tallest map in the conversation
  var ZOOM_MIN = 0.2, ZOOM_MAX = 3, ZOOM_FIT_MAX = 1.2, WHEEL = 0.0015, TAP = 8, MARGIN = 24;
  var TOAST_MS = 15000, ARM_MS = 4000;       // how long "Undo" stays, and how long "Delete" waits for its second tap
  var POLL_MS = 4000, IDLE_STOP_MS = 30 * 60 * 1000;   // look for new boxes every 4 s; stop after 30 min without change
  var SVGNS = 'http://www.w3.org/2000/svg';
  var nextId = 1, pending = {}, context = {}, hostCaps = {}, ready = false;
  var name = null, tree = null, picked = null, pos = {}, view = { x: 0, y: 0, k: 1 }, mapSize = null;
  var timer = null, lastChange = 0, polling = false, picking = 0;   // picking: taps not saved yet
  var undoAction = null, toastTimer = null, armed = null, armTimer = null, trashOpen = false, armedTree = false;
  var $ = function (id) { return document.getElementById(id); };

  // ---------- Language ----------
  // Every text of the page, in 13 languages. A text is a string, or an object of plural forms (one, two, few, many, other)
  // chosen with Intl.PluralRules; {n}, {e}, {t} are filled in. A missing text falls back to English.
  var LANGS = [['en', 'English'], ['zh', '中文'], ['hi', 'हिन्दी'], ['es', 'Español'], ['ar', 'العربية'], ['fr', 'Français'], ['bn', 'বাংলা'],
    ['pt', 'Português'], ['id', 'Bahasa Indonesia'], ['ur', 'اردو'], ['ru', 'Русский'], ['de', 'Deutsch'], ['ja', '日本語']];
  var RTL = { ar: true, ur: true };            // written right to left (the drawing of the tree itself stays left to right)
  var STORE_KEY = 'ramifai-lang';
  var STR = {
    en: { trash: 'Trash', fit: 'Fit', del: 'Delete', cancel: 'Cancel', undo: 'Undo', expand: 'Open the tree', restore: 'Restore', close: 'Close', langLabel: 'Language',
      count: { one: '{n} box', other: '{n} boxes' },
      loadFail: 'The tree could not be loaded.', refreshFail: 'Could not refresh the tree: {e}', pickFail: 'Could not mark the box: {e}',
      cancelFail: 'Could not cancel: {e}', delFail: 'Could not delete: {e}', restoreFail: 'Could not restore: {e}',
      delTreeFail: 'Could not delete the tree: {e}', trashFail: 'Could not read the trash: {e}',
      confirm1: 'Delete? Tap again', confirm: { other: 'Delete {n} boxes? Tap again' },
      deleted1: 'Box deleted.', deleted: { other: '{n} boxes deleted.' }, kept: 'Kept 30 days in the trash.',
      treeDeleted: 'Tree deleted.', treeInTrash: 'This tree is in the trash.',
      trashBoxes: 'Boxes deleted from this tree (kept 30 days)', none: 'None.', trashTrees: 'Deleted trees',
      delTree: 'Delete this tree', delTreeConfirm: 'Delete the whole tree? Tap again',
      today: 'today', days: { one: '{n} day ago', other: '{n} days ago' },
      ariaTree: 'Tree {t}', nextHere: 'Next question here', ariaNext: ', next question here', newBranch: '(new branch from the start)',
      auto: 'Auto: the assistant picks where each question goes. Tap a box to choose.' },
    fr: { trash: 'Corbeille', fit: 'Ajuster', del: 'Supprimer', cancel: 'Annuler', undo: 'Annuler la suppression', expand: "Ouvrir l'arbre", restore: 'Restaurer', close: 'Fermer', langLabel: 'Langue',
      count: { one: '{n} boîte', other: '{n} boîtes' },
      loadFail: "Impossible de charger l'arbre.", refreshFail: "Impossible d'actualiser l'arbre : {e}", pickFail: 'Impossible de marquer la boîte : {e}',
      cancelFail: "Impossible d'annuler : {e}", delFail: 'Impossible de supprimer : {e}', restoreFail: 'Impossible de restaurer : {e}',
      delTreeFail: "Impossible de supprimer l'arbre : {e}", trashFail: 'Impossible de lire la corbeille : {e}',
      confirm1: 'Supprimer ? Touchez à nouveau', confirm: { other: 'Supprimer {n} boîtes ? Touchez à nouveau' },
      deleted1: 'Boîte supprimée.', deleted: { other: '{n} boîtes supprimées.' }, kept: 'Conservé 30 jours dans la corbeille.',
      treeDeleted: 'Arbre supprimé.', treeInTrash: 'Cet arbre est dans la corbeille.',
      trashBoxes: 'Boîtes supprimées de cet arbre (conservées 30 jours)', none: 'Rien.', trashTrees: 'Arbres supprimés',
      delTree: 'Supprimer cet arbre', delTreeConfirm: "Supprimer tout l'arbre ? Touchez à nouveau",
      today: "aujourd'hui", days: { one: 'il y a {n} jour', other: 'il y a {n} jours' },
      ariaTree: 'Arbre {t}', nextHere: 'Prochaine question ici', ariaNext: ', prochaine question ici', newBranch: '(nouvelle branche depuis le début)',
      auto: "Auto : l'assistant choisit où va chaque question. Touchez une boîte pour choisir." },
    es: { trash: 'Papelera', fit: 'Ajustar', del: 'Eliminar', cancel: 'Cancelar', undo: 'Deshacer', expand: 'Abrir el árbol', restore: 'Restaurar', close: 'Cerrar', langLabel: 'Idioma',
      count: { one: '{n} caja', other: '{n} cajas' },
      loadFail: 'No se pudo cargar el árbol.', refreshFail: 'No se pudo actualizar el árbol: {e}', pickFail: 'No se pudo marcar la caja: {e}',
      cancelFail: 'No se pudo cancelar: {e}', delFail: 'No se pudo eliminar: {e}', restoreFail: 'No se pudo restaurar: {e}',
      delTreeFail: 'No se pudo eliminar el árbol: {e}', trashFail: 'No se pudo leer la papelera: {e}',
      confirm1: '¿Eliminar? Toca de nuevo', confirm: { other: '¿Eliminar {n} cajas? Toca de nuevo' },
      deleted1: 'Caja eliminada.', deleted: { other: '{n} cajas eliminadas.' }, kept: 'Se conserva 30 días en la papelera.',
      treeDeleted: 'Árbol eliminado.', treeInTrash: 'Este árbol está en la papelera.',
      trashBoxes: 'Cajas eliminadas de este árbol (se conservan 30 días)', none: 'Nada.', trashTrees: 'Árboles eliminados',
      delTree: 'Eliminar este árbol', delTreeConfirm: '¿Eliminar todo el árbol? Toca de nuevo',
      today: 'hoy', days: { one: 'hace {n} día', other: 'hace {n} días' },
      ariaTree: 'Árbol {t}', nextHere: 'Próxima pregunta aquí', ariaNext: ', próxima pregunta aquí', newBranch: '(nueva rama desde el inicio)',
      auto: 'Auto: el asistente elige dónde va cada pregunta. Toca una caja para elegir.' },
    pt: { trash: 'Lixeira', fit: 'Ajustar', del: 'Excluir', cancel: 'Cancelar', undo: 'Desfazer', expand: 'Abrir a árvore', restore: 'Restaurar', close: 'Fechar', langLabel: 'Idioma',
      count: { one: '{n} caixa', other: '{n} caixas' },
      loadFail: 'Não foi possível carregar a árvore.', refreshFail: 'Não foi possível atualizar a árvore: {e}', pickFail: 'Não foi possível marcar a caixa: {e}',
      cancelFail: 'Não foi possível cancelar: {e}', delFail: 'Não foi possível excluir: {e}', restoreFail: 'Não foi possível restaurar: {e}',
      delTreeFail: 'Não foi possível excluir a árvore: {e}', trashFail: 'Não foi possível ler a lixeira: {e}',
      confirm1: 'Excluir? Toque novamente', confirm: { other: 'Excluir {n} caixas? Toque novamente' },
      deleted1: 'Caixa excluída.', deleted: { other: '{n} caixas excluídas.' }, kept: 'Mantido por 30 dias na lixeira.',
      treeDeleted: 'Árvore excluída.', treeInTrash: 'Esta árvore está na lixeira.',
      trashBoxes: 'Caixas excluídas desta árvore (mantidas por 30 dias)', none: 'Nada.', trashTrees: 'Árvores excluídas',
      delTree: 'Excluir esta árvore', delTreeConfirm: 'Excluir a árvore inteira? Toque novamente',
      today: 'hoje', days: { one: 'há {n} dia', other: 'há {n} dias' },
      ariaTree: 'Árvore {t}', nextHere: 'Próxima pergunta aqui', ariaNext: ', próxima pergunta aqui', newBranch: '(nova ramificação desde o início)',
      auto: 'Auto: o assistente escolhe onde vai cada pergunta. Toque em uma caixa para escolher.' },
    de: { trash: 'Papierkorb', fit: 'Anpassen', del: 'Löschen', cancel: 'Abbrechen', undo: 'Rückgängig', expand: 'Baum öffnen', restore: 'Wiederherstellen', close: 'Schließen', langLabel: 'Sprache',
      count: { one: '{n} Feld', other: '{n} Felder' },
      loadFail: 'Der Baum konnte nicht geladen werden.', refreshFail: 'Der Baum konnte nicht aktualisiert werden: {e}', pickFail: 'Das Feld konnte nicht markiert werden: {e}',
      cancelFail: 'Abbrechen nicht möglich: {e}', delFail: 'Löschen nicht möglich: {e}', restoreFail: 'Wiederherstellen nicht möglich: {e}',
      delTreeFail: 'Der Baum konnte nicht gelöscht werden: {e}', trashFail: 'Der Papierkorb konnte nicht gelesen werden: {e}',
      confirm1: 'Löschen? Nochmal tippen', confirm: { other: '{n} Felder löschen? Nochmal tippen' },
      deleted1: 'Feld gelöscht.', deleted: { other: '{n} Felder gelöscht.' }, kept: '30 Tage im Papierkorb aufbewahrt.',
      treeDeleted: 'Baum gelöscht.', treeInTrash: 'Dieser Baum liegt im Papierkorb.',
      trashBoxes: 'Aus diesem Baum gelöschte Felder (30 Tage aufbewahrt)', none: 'Keine.', trashTrees: 'Gelöschte Bäume',
      delTree: 'Diesen Baum löschen', delTreeConfirm: 'Ganzen Baum löschen? Nochmal tippen',
      today: 'heute', days: { one: 'vor {n} Tag', other: 'vor {n} Tagen' },
      ariaTree: 'Baum {t}', nextHere: 'Nächste Frage hier', ariaNext: ', nächste Frage hier', newBranch: '(neuer Zweig ab dem Anfang)',
      auto: 'Auto: Der Assistent wählt, wohin jede Frage kommt. Tippe auf ein Feld, um zu wählen.' },
    ru: { trash: 'Корзина', fit: 'По размеру', del: 'Удалить', cancel: 'Отмена', undo: 'Отменить', expand: 'Открыть дерево', restore: 'Восстановить', close: 'Закрыть', langLabel: 'Язык',
      count: { one: '{n} ячейка', few: '{n} ячейки', many: '{n} ячеек', other: '{n} ячейки' },
      loadFail: 'Не удалось загрузить дерево.', refreshFail: 'Не удалось обновить дерево: {e}', pickFail: 'Не удалось отметить ячейку: {e}',
      cancelFail: 'Не удалось отменить: {e}', delFail: 'Не удалось удалить: {e}', restoreFail: 'Не удалось восстановить: {e}',
      delTreeFail: 'Не удалось удалить дерево: {e}', trashFail: 'Не удалось прочитать корзину: {e}',
      confirm1: 'Удалить? Нажмите ещё раз',
      confirm: { one: 'Удалить {n} ячейку? Нажмите ещё раз', few: 'Удалить {n} ячейки? Нажмите ещё раз', many: 'Удалить {n} ячеек? Нажмите ещё раз', other: 'Удалить {n} ячейки? Нажмите ещё раз' },
      deleted1: 'Ячейка удалена.',
      deleted: { one: '{n} ячейка удалена.', few: '{n} ячейки удалены.', many: '{n} ячеек удалено.', other: '{n} ячейки удалены.' },
      kept: 'Хранится 30 дней в корзине.',
      treeDeleted: 'Дерево удалено.', treeInTrash: 'Это дерево в корзине.',
      trashBoxes: 'Ячейки, удалённые из этого дерева (хранятся 30 дней)', none: 'Пусто.', trashTrees: 'Удалённые деревья',
      delTree: 'Удалить это дерево', delTreeConfirm: 'Удалить всё дерево? Нажмите ещё раз',
      today: 'сегодня', days: { one: '{n} день назад', few: '{n} дня назад', many: '{n} дней назад', other: '{n} дня назад' },
      ariaTree: 'Дерево {t}', nextHere: 'Следующий вопрос здесь', ariaNext: ', следующий вопрос здесь', newBranch: '(новая ветка от начала)',
      auto: 'Авто: ассистент сам выбирает, куда пойдёт каждый вопрос. Нажмите на ячейку, чтобы выбрать.' },
    id: { trash: 'Tempat sampah', fit: 'Pas', del: 'Hapus', cancel: 'Batal', undo: 'Urungkan', expand: 'Buka pohon', restore: 'Pulihkan', close: 'Tutup', langLabel: 'Bahasa',
      count: { other: '{n} kotak' },
      loadFail: 'Pohon tidak dapat dimuat.', refreshFail: 'Tidak dapat memperbarui pohon: {e}', pickFail: 'Tidak dapat menandai kotak: {e}',
      cancelFail: 'Tidak dapat membatalkan: {e}', delFail: 'Tidak dapat menghapus: {e}', restoreFail: 'Tidak dapat memulihkan: {e}',
      delTreeFail: 'Tidak dapat menghapus pohon: {e}', trashFail: 'Tidak dapat membaca tempat sampah: {e}',
      confirm1: 'Hapus? Ketuk lagi', confirm: { other: 'Hapus {n} kotak? Ketuk lagi' },
      deleted1: 'Kotak dihapus.', deleted: { other: '{n} kotak dihapus.' }, kept: 'Disimpan 30 hari di tempat sampah.',
      treeDeleted: 'Pohon dihapus.', treeInTrash: 'Pohon ini ada di tempat sampah.',
      trashBoxes: 'Kotak yang dihapus dari pohon ini (disimpan 30 hari)', none: 'Kosong.', trashTrees: 'Pohon yang dihapus',
      delTree: 'Hapus pohon ini', delTreeConfirm: 'Hapus seluruh pohon? Ketuk lagi',
      today: 'hari ini', days: { other: '{n} hari lalu' },
      ariaTree: 'Pohon {t}', nextHere: 'Pertanyaan berikutnya di sini', ariaNext: ', pertanyaan berikutnya di sini', newBranch: '(cabang baru dari awal)',
      auto: 'Otomatis: asisten memilih ke mana setiap pertanyaan masuk. Ketuk sebuah kotak untuk memilih.' },
    zh: { trash: '回收站', fit: '适应', del: '删除', cancel: '取消', undo: '撤销', expand: '打开树', restore: '恢复', close: '关闭', langLabel: '语言',
      count: { other: '{n} 个框' },
      loadFail: '无法加载这棵树。', refreshFail: '无法刷新这棵树：{e}', pickFail: '无法标记该框：{e}',
      cancelFail: '无法取消：{e}', delFail: '无法删除：{e}', restoreFail: '无法恢复：{e}',
      delTreeFail: '无法删除这棵树：{e}', trashFail: '无法读取回收站：{e}',
      confirm1: '删除？再点一次', confirm: { other: '删除 {n} 个框？再点一次' },
      deleted1: '已删除该框。', deleted: { other: '已删除 {n} 个框。' }, kept: '在回收站中保留 30 天。',
      treeDeleted: '已删除这棵树。', treeInTrash: '这棵树在回收站中。',
      trashBoxes: '已从这棵树删除的框（保留 30 天）', none: '无。', trashTrees: '已删除的树',
      delTree: '删除这棵树', delTreeConfirm: '删除整棵树？再点一次',
      today: '今天', days: { other: '{n} 天前' },
      ariaTree: '树 {t}', nextHere: '下一个问题放这里', ariaNext: '，下一个问题放这里', newBranch: '（从起点开始的新分支）',
      auto: '自动：由助手决定每个问题放在哪里。点按一个框即可选择。' },
    ja: { trash: 'ゴミ箱', fit: '全体表示', del: '削除', cancel: 'キャンセル', undo: '元に戻す', expand: 'ツリーを開く', restore: '復元', close: '閉じる', langLabel: '言語',
      count: { other: '{n} 個のボックス' },
      loadFail: 'ツリーを読み込めませんでした。', refreshFail: 'ツリーを更新できませんでした：{e}', pickFail: 'ボックスに印を付けられませんでした：{e}',
      cancelFail: 'キャンセルできませんでした：{e}', delFail: '削除できませんでした：{e}', restoreFail: '復元できませんでした：{e}',
      delTreeFail: 'ツリーを削除できませんでした：{e}', trashFail: 'ゴミ箱を読み込めませんでした：{e}',
      confirm1: '削除しますか？もう一度タップ', confirm: { other: '{n} 個のボックスを削除しますか？もう一度タップ' },
      deleted1: 'ボックスを削除しました。', deleted: { other: '{n} 個のボックスを削除しました。' }, kept: 'ゴミ箱に30日間保管されます。',
      treeDeleted: 'ツリーを削除しました。', treeInTrash: 'このツリーはゴミ箱にあります。',
      trashBoxes: 'このツリーから削除されたボックス（30日間保管）', none: 'なし。', trashTrees: '削除されたツリー',
      delTree: 'このツリーを削除', delTreeConfirm: 'ツリー全体を削除しますか？もう一度タップ',
      today: '今日', days: { other: '{n} 日前' },
      ariaTree: 'ツリー {t}', nextHere: '次の質問はここ', ariaNext: '、次の質問はここ', newBranch: '（最初からの新しい枝）',
      auto: '自動：アシスタントが各質問の置き場所を選びます。ボックスをタップして選択できます。' },
    hi: { trash: 'ट्रैश', fit: 'फ़िट करें', del: 'हटाएँ', cancel: 'रद्द करें', undo: 'पूर्ववत करें', expand: 'पेड़ खोलें', restore: 'पुनः स्थापित करें', close: 'बंद करें', langLabel: 'भाषा',
      count: { other: '{n} बॉक्स' },
      loadFail: 'पेड़ लोड नहीं हो सका।', refreshFail: 'पेड़ रीफ़्रेश नहीं हो सका: {e}', pickFail: 'बॉक्स पर निशान नहीं लग सका: {e}',
      cancelFail: 'रद्द नहीं हो सका: {e}', delFail: 'हटाया नहीं जा सका: {e}', restoreFail: 'पुनः स्थापित नहीं हो सका: {e}',
      delTreeFail: 'पेड़ हटाया नहीं जा सका: {e}', trashFail: 'ट्रैश पढ़ा नहीं जा सका: {e}',
      confirm1: 'हटाएँ? फिर से टैप करें', confirm: { other: '{n} बॉक्स हटाएँ? फिर से टैप करें' },
      deleted1: 'बॉक्स हटा दिया गया।', deleted: { other: '{n} बॉक्स हटा दिए गए।' }, kept: 'ट्रैश में 30 दिन तक रखा जाएगा।',
      treeDeleted: 'पेड़ हटा दिया गया।', treeInTrash: 'यह पेड़ ट्रैश में है।',
      trashBoxes: 'इस पेड़ से हटाए गए बॉक्स (30 दिन तक रखे जाते हैं)', none: 'कोई नहीं।', trashTrees: 'हटाए गए पेड़',
      delTree: 'इस पेड़ को हटाएँ', delTreeConfirm: 'पूरा पेड़ हटाएँ? फिर से टैप करें',
      today: 'आज', days: { other: '{n} दिन पहले' },
      ariaTree: 'पेड़ {t}', nextHere: 'अगला प्रश्न यहाँ', ariaNext: ', अगला प्रश्न यहाँ', newBranch: '(शुरुआत से नई शाखा)',
      auto: 'ऑटो: सहायक तय करता है कि हर प्रश्न कहाँ जाएगा। चुनने के लिए किसी बॉक्स पर टैप करें।' },
    bn: { trash: 'ট্র্যাশ', fit: 'ফিট করুন', del: 'মুছুন', cancel: 'বাতিল', undo: 'পূর্বাবস্থায় ফেরান', expand: 'গাছ খুলুন', restore: 'পুনরুদ্ধার', close: 'বন্ধ করুন', langLabel: 'ভাষা',
      count: { other: '{n}টি বক্স' },
      loadFail: 'গাছটি লোড করা যায়নি।', refreshFail: 'গাছটি রিফ্রেশ করা যায়নি: {e}', pickFail: 'বক্সটি চিহ্নিত করা যায়নি: {e}',
      cancelFail: 'বাতিল করা যায়নি: {e}', delFail: 'মোছা যায়নি: {e}', restoreFail: 'পুনরুদ্ধার করা যায়নি: {e}',
      delTreeFail: 'গাছটি মোছা যায়নি: {e}', trashFail: 'ট্র্যাশ পড়া যায়নি: {e}',
      confirm1: 'মুছবেন? আবার ট্যাপ করুন', confirm: { other: '{n}টি বক্স মুছবেন? আবার ট্যাপ করুন' },
      deleted1: 'বক্সটি মুছে ফেলা হয়েছে।', deleted: { other: '{n}টি বক্স মুছে ফেলা হয়েছে।' }, kept: 'ট্র্যাশে 30 দিন রাখা হবে।',
      treeDeleted: 'গাছটি মুছে ফেলা হয়েছে।', treeInTrash: 'এই গাছটি ট্র্যাশে আছে।',
      trashBoxes: 'এই গাছ থেকে মোছা বক্স (30 দিন রাখা হয়)', none: 'কিছু নেই।', trashTrees: 'মোছা গাছ',
      delTree: 'এই গাছটি মুছুন', delTreeConfirm: 'পুরো গাছ মুছবেন? আবার ট্যাপ করুন',
      today: 'আজ', days: { other: '{n} দিন আগে' },
      ariaTree: 'গাছ {t}', nextHere: 'পরের প্রশ্ন এখানে', ariaNext: ', পরের প্রশ্ন এখানে', newBranch: '(শুরু থেকে নতুন শাখা)',
      auto: 'অটো: সহকারী ঠিক করে প্রতিটি প্রশ্ন কোথায় যাবে। বেছে নিতে একটি বক্সে ট্যাপ করুন।' },
    ar: { trash: 'سلة المحذوفات', fit: 'ملاءمة', del: 'حذف', cancel: 'إلغاء', undo: 'تراجع', expand: 'فتح الشجرة', restore: 'استعادة', close: 'إغلاق', langLabel: 'اللغة',
      count: { one: 'مربع واحد', two: 'مربعان', few: '{n} مربعات', many: '{n} مربعًا', other: '{n} مربع' },
      loadFail: 'تعذّر تحميل الشجرة.', refreshFail: 'تعذّر تحديث الشجرة: {e}', pickFail: 'تعذّر تمييز المربع: {e}',
      cancelFail: 'تعذّر الإلغاء: {e}', delFail: 'تعذّر الحذف: {e}', restoreFail: 'تعذّرت الاستعادة: {e}',
      delTreeFail: 'تعذّر حذف الشجرة: {e}', trashFail: 'تعذّرت قراءة سلة المحذوفات: {e}',
      confirm1: 'حذف؟ اضغط مرة أخرى',
      confirm: { two: 'حذف المربعين؟ اضغط مرة أخرى', few: 'حذف {n} مربعات؟ اضغط مرة أخرى', many: 'حذف {n} مربعًا؟ اضغط مرة أخرى', other: 'حذف {n} مربع؟ اضغط مرة أخرى' },
      deleted1: 'تم حذف المربع.',
      deleted: { two: 'تم حذف مربعين.', few: 'تم حذف {n} مربعات.', many: 'تم حذف {n} مربعًا.', other: 'تم حذف {n} مربع.' },
      kept: 'يُحفظ 30 يومًا في سلة المحذوفات.',
      treeDeleted: 'تم حذف الشجرة.', treeInTrash: 'هذه الشجرة في سلة المحذوفات.',
      trashBoxes: 'مربعات محذوفة من هذه الشجرة (تُحفظ 30 يومًا)', none: 'لا شيء.', trashTrees: 'أشجار محذوفة',
      delTree: 'حذف هذه الشجرة', delTreeConfirm: 'حذف الشجرة كاملة؟ اضغط مرة أخرى',
      today: 'اليوم', days: { one: 'منذ يوم واحد', two: 'منذ يومين', few: 'منذ {n} أيام', many: 'منذ {n} يومًا', other: 'منذ {n} يوم' },
      ariaTree: 'الشجرة {t}', nextHere: 'السؤال التالي هنا', ariaNext: '، السؤال التالي هنا', newBranch: '(فرع جديد من البداية)',
      auto: 'تلقائي: المساعد يختار مكان كل سؤال. اضغط على مربع للاختيار.' },
    ur: { trash: 'ردی کی ٹوکری', fit: 'فٹ کریں', del: 'حذف کریں', cancel: 'منسوخ کریں', undo: 'واپس کریں', expand: 'درخت کھولیں', restore: 'بحال کریں', close: 'بند کریں', langLabel: 'زبان',
      count: { one: '{n} خانہ', other: '{n} خانے' },
      loadFail: 'درخت لوڈ نہیں ہو سکا۔', refreshFail: 'درخت ریفریش نہیں ہو سکا: {e}', pickFail: 'خانے پر نشان نہیں لگ سکا: {e}',
      cancelFail: 'منسوخ نہیں ہو سکا: {e}', delFail: 'حذف نہیں ہو سکا: {e}', restoreFail: 'بحال نہیں ہو سکا: {e}',
      delTreeFail: 'درخت حذف نہیں ہو سکا: {e}', trashFail: 'ردی کی ٹوکری نہیں پڑھی جا سکی: {e}',
      confirm1: 'حذف کریں؟ دوبارہ ٹیپ کریں', confirm: { other: '{n} خانے حذف کریں؟ دوبارہ ٹیپ کریں' },
      deleted1: 'خانہ حذف ہو گیا۔', deleted: { other: '{n} خانے حذف ہو گئے۔' }, kept: 'ردی کی ٹوکری میں 30 دن رکھا جائے گا۔',
      treeDeleted: 'درخت حذف ہو گیا۔', treeInTrash: 'یہ درخت ردی کی ٹوکری میں ہے۔',
      trashBoxes: 'اس درخت سے حذف کیے گئے خانے (30 دن رکھے جاتے ہیں)', none: 'کوئی نہیں۔', trashTrees: 'حذف شدہ درخت',
      delTree: 'اس درخت کو حذف کریں', delTreeConfirm: 'پورا درخت حذف کریں؟ دوبارہ ٹیپ کریں',
      today: 'آج', days: { other: '{n} دن پہلے' },
      ariaTree: 'درخت {t}', nextHere: 'اگلا سوال یہاں', ariaNext: '، اگلا سوال یہاں', newBranch: '(شروع سے نئی شاخ)',
      auto: 'خودکار: اسسٹنٹ طے کرتا ہے کہ ہر سوال کہاں جائے۔ منتخب کرنے کے لیے کسی خانے پر ٹیپ کریں۔' }
  };
  var lang = 'en', chosen = null;              // chosen: the language picked with the selector, if any
  function knownLang(code) {                    // "fr-CA" -> "fr"; null when the page has no such language
    var c = String(code || '').toLowerCase().split(/[-_]/)[0];
    if (c === 'in') c = 'id';
    for (var i = 0; i < LANGS.length; i++) if (LANGS[i][0] === c) return c;
    return null;
  }
  function storedLang() { try { return knownLang(localStorage.getItem(STORE_KEY)); } catch (e) { return null; } }
  // The selector's choice, else the language the assistant reports, else the browser's, else English
  function chooseLang() {
    var l = chosen || knownLang(context.locale);
    var list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    for (var i = 0; !l && i < list.length; i++) l = knownLang(list[i]);
    return l || 'en';
  }
  function plural(n) { try { return new Intl.PluralRules(lang).select(n); } catch (e) { return n === 1 ? 'one' : 'other'; } }
  function t(key, v) {                          // the text in the current language; {n}, {e}, {t} come from v
    var d = (STR[lang] || {})[key];
    if (d == null) d = STR.en[key];
    if (d !== null && typeof d === 'object') { var c = plural(v && v.n); d = d[c] != null ? d[c] : d.other; }
    return String(d).replace(/\{(\w+)\}/g, function (m, k) { return v && v[k] != null ? v[k] : m; });
  }
  var lastTrash = null;
  function applyLang() {
    lang = chooseLang();
    var root = document.documentElement;
    root.lang = lang;
    root.dir = RTL[lang] ? 'rtl' : 'ltr';
    $('trashBtn').textContent = t('trash'); $('fit').textContent = t('fit'); $('cancel').textContent = t('cancel');
    $('undo').textContent = t('undo'); $('expand').textContent = t('expand');
    $('lang').value = lang; $('lang').setAttribute('aria-label', t('langLabel'));
    disarm();
    if (tree) render();
    if (trashOpen && lastTrash) renderTrash(lastTrash);
    resize();
  }
  LANGS.forEach(function (l) { var o = document.createElement('option'); o.value = l[0]; o.textContent = l[1]; $('lang').appendChild(o); });
  $('lang').addEventListener('change', function () {
    chosen = knownLang($('lang').value);
    try { localStorage.setItem(STORE_KEY, chosen); } catch (e) {}   // the storage may be unavailable: the choice then lasts until the page closes
    applyLang();
  });

  // ---------- Messages with the assistant ----------
  function send(m) { window.parent.postMessage(m, '*'); }
  function request(method, params) {
    var id = nextId++;
    send({ jsonrpc: '2.0', id: id, method: method, params: params });
    return new Promise(function (resolve, reject) { pending[id] = { resolve: resolve, reject: reject }; });
  }
  function notify(method, params) { send({ jsonrpc: '2.0', method: method, params: params || {} }); }
  function callTool(tool, args) {               // a tool of the Ramifai server; rejects on any error
    return request('tools/call', { name: tool, arguments: args }).then(function (r) {
      if (!r || r.isError || !r.structuredContent) throw new Error((r && r.content && r.content[0] && r.content[0].text) || 'Error');
      return r.structuredContent;
    });
  }
  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var m = event.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.id != null && !m.method && pending[m.id]) {              // answer to one of our requests
      var p = pending[m.id];
      delete pending[m.id];
      if (m.error) p.reject(new Error(m.error.message || 'Error')); else p.resolve(m.result);
      return;
    }
    if (m.method === 'ui/notifications/tool-result') onToolResult(m.params || {});
    else if (m.method === 'ui/notifications/host-context-changed') applyContext(m.params || {});
    else if (m.id != null) send({ jsonrpc: '2.0', id: m.id, result: {} });   // other requests (ping, teardown): acknowledged
  });

  // ---------- Look and layout, from what the assistant reports ----------
  function applyContext(change) {
    for (var k in change) context[k] = change[k];
    var root = document.documentElement;
    if (context.theme === 'light' || context.theme === 'dark') root.style.colorScheme = context.theme;
    var vars = (context.styles && context.styles.variables) || {};
    for (var v in vars) if (vars[v] != null) root.style.setProperty(v, vars[v]);
    var fonts = context.styles && context.styles.css && context.styles.css.fonts;
    if (fonts && !$('host-fonts')) { var s = document.createElement('style'); s.id = 'host-fonts'; s.textContent = fonts; document.head.appendChild(s); }
    var safe = context.safeAreaInsets || {};
    ['top', 'right', 'bottom', 'left'].forEach(function (side) { root.style.setProperty('--safe-' + side, (safe[side] || 0) + 'px'); });
    var full = context.displayMode === 'fullscreen';
    document.body.className = full ? 'full' : 'inline';
    var size = context.containerDimensions || {};
    root.style.setProperty('--full-height', size.height ? size.height + 'px' : '100vh');
    $('fit').hidden = !full;
    $('trashBtn').hidden = !full;
    if (!full) { trashOpen = false; $('trash').hidden = true; }
    if (chooseLang() !== lang) applyLang();   // the assistant reports another language
    $('expand').hidden = full || !(context.availableDisplayModes || []).includes('fullscreen');
    if (tree) { render(); fit(); }
  }
  function resize() {                          // in the conversation, tells the assistant the height the card needs
    if (!ready || document.body.className === 'full') return;
    var root = document.documentElement, before = root.style.height;
    root.style.height = 'max-content';
    var h = Math.ceil(root.getBoundingClientRect().height);
    root.style.height = before;
    notify('ui/notifications/size-changed', { height: h });
  }
  function showError(text) { $('error').textContent = text || ''; $('error').hidden = !text; resize(); }

  // ---------- The tree, kept up to date ----------
  function onToolResult(result) {
    var info = result.structuredContent || {};
    if (!info.tree) return;
    name = info.tree;
    refresh(true);
  }
  // Asks the server for the tree; when it changed, draws it again. "first": the first load, which always draws.
  function refresh(first) {
    if (!name || polling) return;
    polling = true;
    callTool('get_tree_view', { tree: name, known: first || !tree ? undefined : tree.changed }).then(function (t) {
      polling = false;
      if (t.unchanged) { if (Date.now() - lastChange > IDLE_STOP_MS) stopPolling(); return; }
      var grew = !tree || t.nodes.length !== tree.nodes.length;
      var before = picked;
      tree = t;
      if (!picking) picked = t.next || null;   // while a tap is being saved, the page's choice stands
      lastChange = Date.now();
      if (before && !picked) tellModel(null);   // the tapped box was used: the assistant chooses again
      showError('');
      render();
      if (grew) fit();
      startPolling();
    }, function (e) {
      polling = false;
      if (first) { $('count').textContent = t('loadFail'); $('skeleton').hidden = true; resize(); }
      else showError(t('refreshFail', { e: e.message }));
    });
  }
  function startPolling() { if (!timer) timer = setInterval(function () { if (document.visibilityState === 'visible') refresh(false); }, POLL_MS); }
  function stopPolling() { clearInterval(timer); timer = null; }
  function wake() { lastChange = Date.now(); if (tree && !timer) { startPolling(); refresh(false); } }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') wake(); });

  // ---------- "Next question here" ----------
  function pick(id) {
    if (!tree || id === picked) return;
    var before = picked;
    picked = id;                                // shown at once, then saved on the server
    picking++;
    render();
    keepInView(id);
    callTool('pick_box', { tree: name, box: id }).then(function () { picking--; showError(''); tellModel(id); }, function (e) {
      picking--;
      picked = before;
      render();
      showError(t('pickFail', { e: e.message }));
    });
  }
  // Tells the assistant which box was tapped, when it accepts context from the page
  function tellModel(id) {
    if (!hostCaps.updateModelContext || !tree) return;
    var n = id && byId(id);
    var text = n ? 'Ramifai: in the tree "' + name + '", the user tapped the box "' + id + '" (' + label(n) + ') as ' +
      '"Next question here". Their next question follows from it: read_branch on it before answering; add_exchange ' +
      'will put the new box under it.'
      : 'Ramifai: no box is tapped any more in the tree "' + name + '"; choose where the next box goes.';
    request('ui/update-model-context', { content: [{ type: 'text', text: text }] }).catch(function () {});
  }
  $('cancel').addEventListener('click', function () {
    var before = picked;
    picked = null;
    picking++;
    render();
    callTool('pick_box', { tree: name, box: null }).then(function () { picking--; showError(''); tellModel(null); }, function (e) {
      picking--;
      picked = before;
      render();
      showError(t('cancelFail', { e: e.message }));
    });
  });

  // ---------- Trash: delete, undo, restore ----------
  function toast(text, undo) {                  // a message with "Undo" for a few seconds
    clearTimeout(toastTimer);
    undoAction = undo || null;
    $('toast').querySelector('.text').textContent = text;
    $('undo').hidden = !undo;
    $('toast').hidden = false;
    toastTimer = setTimeout(function () { $('toast').hidden = true; undoAction = null; resize(); }, TOAST_MS);
    resize();
  }
  $('undo').addEventListener('click', function () {
    var undo = undoAction;
    clearTimeout(toastTimer);
    $('toast').hidden = true;
    undoAction = null;
    if (undo) undo();
    resize();
  });
  function disarm() { armed = null; clearTimeout(armTimer); $('del').textContent = t('del'); }
  function subtreeSize(id) { var n = 1; childrenOf(id).forEach(function (c) { n += subtreeSize(c.id); }); return n; }
  // "Delete" needs two taps: the first says what will go, the second does it
  $('del').addEventListener('click', function () {
    var id = picked;
    if (!tree || !id || id === ROOT) return;
    if (armed !== id) {
      var n = subtreeSize(id);
      armed = id;
      $('del').textContent = n > 1 ? t('confirm', { n: n }) : t('confirm1');
      clearTimeout(armTimer);
      armTimer = setTimeout(disarm, ARM_MS);
      return;
    }
    disarm();
    deleteBox(id);
  });
  function deleteBox(id) {
    var tapped = picked;
    callTool('delete_box', { tree: name, box: id }).then(function (r) {
      if (tapped === id) { picked = null; tellModel(null); }
      showError('');
      toast((r.removed > 1 ? t('deleted', { n: r.removed }) : t('deleted1')) + ' ' + t('kept'), function () { restoreBox(id); });
      refresh(true);
    }, function (e) { showError(t('delFail', { e: e.message })); });
  }
  function restoreBox(id) {
    return callTool('restore_box', { tree: name, box: id }).then(function () { showError(''); refresh(true); },
      function (e) { showError(t('restoreFail', { e: e.message })); });
  }
  function restoreTree(treeName) {              // the tree is opened again in the drawing
    return callTool('restore_tree', { tree: treeName }).then(function () {
      showError('');
      name = treeName; tree = null; picked = null; trashOpen = false; $('trash').hidden = true;
      refresh(true);
    }, function (e) { showError(t('restoreFail', { e: e.message })); });
  }
  function deleteTree() {
    var was = name;
    callTool('delete_tree', { tree: was }).then(function () {
      showError('');
      stopPolling();
      tree = null; picked = null; trashOpen = false; $('trash').hidden = true; $('banner').hidden = true;
      $('thread').textContent = ''; $('count').textContent = '';
      $('map').textContent = '';
      $('map').appendChild(html('p', 'gone', t('treeInTrash')));
      toast(t('treeDeleted') + ' ' + t('kept'), function () { restoreTree(was); });
    }, function (e) { showError(t('delTreeFail', { e: e.message })); });
  }
  function ago(iso) {
    var d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
    return d < 1 ? t('today') : t('days', { n: d });
  }
  function trashRow(parent, text, action) {
    var row = html('div', 'row');
    row.appendChild(html('span', '', text));
    var b = html('button', '', t('restore'));
    b.type = 'button';
    b.addEventListener('click', action);
    row.appendChild(b);
    parent.appendChild(row);
  }
  function loadTrash() {
    if (!name) return;
    callTool('get_trash', { tree: name }).then(renderTrash, function (e) { showError(t('trashFail', { e: e.message })); });
  }
  function renderTrash(data) {
    lastTrash = data;
    var box = $('trash');
    box.textContent = '';
    box.hidden = !trashOpen;
    if (!trashOpen) { resize(); return; }
    box.appendChild(html('h2', '', t('trashBoxes')));
    if (!data.boxes.length) box.appendChild(html('p', 'none', t('none')));
    data.boxes.forEach(function (b) {
      trashRow(box, (b.ico ? b.ico + ' ' : '') + (b.kw || b.box) + (b.count > 1 ? ' +' + (b.count - 1) : '') + ' · ' + ago(b.at),
        function () { restoreBox(b.box).then(loadTrash); });
    });
    box.appendChild(html('h2', '', t('trashTrees')));
    if (!data.trees.length) box.appendChild(html('p', 'none', t('none')));
    data.trees.forEach(function (x) {
      trashRow(box, x.name + ' · ' + ago(x.at), function () { restoreTree(x.name); });
    });
    var foot = html('div', 'foot');
    var del = html('button', 'danger', t('delTree'));
    del.type = 'button';
    del.addEventListener('click', function () {   // two taps here too
      if (!armedTree) {
        armedTree = true;
        del.textContent = t('delTreeConfirm');
        setTimeout(function () { armedTree = false; del.textContent = t('delTree'); }, ARM_MS);
        return;
      }
      armedTree = false;
      deleteTree();
    });
    var close = html('button', '', t('close'));
    close.type = 'button';
    close.addEventListener('click', function () { trashOpen = false; box.hidden = true; resize(); });
    if (tree) foot.appendChild(del);              // nothing to delete when the tree is already in the trash
    foot.appendChild(close);
    box.appendChild(foot);
    resize();
  }
  $('trashBtn').addEventListener('click', function () {
    trashOpen = !trashOpen;
    if (trashOpen) loadTrash(); else { $('trash').hidden = true; resize(); }
  });

  // ---------- Drawing ----------
  var byId = function (id) { for (var i = 0; i < tree.nodes.length; i++) if (tree.nodes[i].id === id) return tree.nodes[i]; return null; };
  var childrenOf = function (id) { return tree.nodes.filter(function (n) { return n.parent === id && n.id !== ROOT; }); };
  function pathTo(id) {                         // nodes from the root down to id
    var out = [], n = byId(id), guard = 0;
    while (n && guard++ <= tree.nodes.length) { out.unshift(n); n = byId(n.parent); }
    return out;
  }
  var latest = function () { var n = tree.nodes[tree.nodes.length - 1]; return n ? n.id : ROOT; };
  var current = function () { return picked || latest(); };   // the box whose thread is shown
  var label = function (n) { return (n.ico ? n.ico + ' ' : '') + (n.kw || ''); };
  var shorten = function (s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  function el(tag, attrs, text) {
    var e = document.createElementNS(SVGNS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  function html(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // Layout: y = depth; x = leaf rank, each parent centred above its children (as in the app)
  function layout() {
    pos = {};
    var leaf = 0;
    function place(id, depth) {
      var k = childrenOf(id).map(function (n) { return n.id; });
      k.forEach(function (c) { place(c, depth + 1); });
      pos[id] = { x: k.length ? (pos[k[0]].x + pos[k[k.length - 1]].x) / 2 : (leaf++) * GAP_X, y: depth * GAP_Y };
    }
    // The "Start" box only shows an empty tree: once there is a first exchange, it is left out and the first
    // boxes take its place (several boxes side by side when new subjects start from the root)
    if (tree.nodes.length > 1 && !(byId(ROOT) || {}).q) childrenOf(ROOT).forEach(function (n) { place(n.id, 0); });
    else place(ROOT, 0);
  }
  function render() {
    layout();
    var on = {};
    pathTo(current()).forEach(function (n) { on[n.id] = true; });
    var svg = el('svg', { role: 'img', 'aria-label': t('ariaTree', { t: tree.title || '' }) });
    var defs = el('defs', {});
    [['arrow', 'arrow', 12], ['arrow-on', 'arrow-on', 14]].forEach(function (m) {
      var mk = el('marker', { id: m[0], viewBox: '0 0 10 10', refX: 6, refY: 5, markerWidth: m[2], markerHeight: m[2], markerUnits: 'userSpaceOnUse', orient: 'auto' });
      mk.appendChild(el('path', { 'class': m[1], d: 'M0,0 L10,5 L0,10 z' }));
      defs.appendChild(mk);
    });
    svg.appendChild(defs);
    var layer = el('g', { id: 'layer' });
    var links = tree.nodes.filter(function (n) { return n.id !== ROOT && pos[n.parent] && pos[n.id]; })
      .sort(function (a, b) { return (on[a.id] ? 1 : 0) - (on[b.id] ? 1 : 0); });   // the current path is drawn on top
    links.forEach(function (n) {
      var a = pos[n.parent], b = pos[n.id], y0 = a.y + H / 2, y1 = b.y - H / 2 - ARROW_GAP, my = (y0 + y1) / 2;
      layer.appendChild(el('path', { d: 'M' + a.x + ',' + y0 + ' C' + a.x + ',' + my + ' ' + b.x + ',' + my + ' ' + b.x + ',' + y1,
        'class': on[n.id] ? 'link on' : 'link', 'marker-end': on[n.id] ? 'url(#arrow-on)' : 'url(#arrow)' }));
    });
    tree.nodes.forEach(function (n) {
      if (!pos[n.id]) return;
      var g = el('g', { 'class': 'box' + (n.id === ROOT ? ' root' : '') + (n.id === picked ? ' picked' : on[n.id] ? ' on' : ''),
        transform: 'translate(' + pos[n.id].x + ',' + pos[n.id].y + ')', 'data-id': n.id, tabindex: 0, role: 'button',
        'aria-label': (n.kw || '') + (n.id === picked ? t('ariaNext') : '') });
      if (n.id === picked) g.appendChild(el('rect', { 'class': 'halo', x: -W / 2, y: -H / 2, width: W, height: H, rx: H / 2 }));
      g.appendChild(el('rect', { 'class': 'body', x: -W / 2, y: -H / 2, width: W, height: H, rx: H / 2 }));
      g.appendChild(el('text', { 'text-anchor': 'middle', dy: '0.35em' }, shorten(label(n), KEYWORD_LENGTH)));
      g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(n.id); } });
      layer.appendChild(g);
    });
    if (picked && pos[picked]) {                // the flag, drawn last so nothing covers it
      var p = pos[picked], top = p.y - H / 2 - FLAG_GAP - FLAG_H;
      var flag = el('g', { 'class': 'flag', 'aria-hidden': 'true' });
      flag.appendChild(el('rect', { x: p.x - FLAG_W / 2, y: top, width: FLAG_W, height: FLAG_H, rx: FLAG_H / 2 }));
      flag.appendChild(el('path', { d: 'M' + (p.x - FLAG_TIP) + ',' + (top + FLAG_H) + ' L' + (p.x + FLAG_TIP) + ',' + (top + FLAG_H) +
        ' L' + p.x + ',' + (top + FLAG_H + FLAG_TIP) + ' z' }));
      flag.appendChild(el('text', { x: p.x, y: top + FLAG_H / 2, 'text-anchor': 'middle', dy: '0.35em' }, t('nextHere')));
      layer.appendChild(flag);
    }
    svg.appendChild(layer);
    $('map').textContent = '';
    $('map').appendChild(svg);
    $('title').textContent = tree.title || tree.name;
    var count = tree.nodes.length - 1;
    $('count').textContent = t('count', { n: count });
    renderBanner();
    renderThread();
    applyView();
    syncMapSize();
  }
  function renderBanner() {
    var b = $('banner'), text = b.querySelector('.text'), n = picked && byId(picked);
    b.hidden = false;
    b.className = n ? 'picked' : 'auto';
    text.textContent = '';
    if (n) {
      text.appendChild(document.createTextNode('📍 ' + t('nextHere')));
      text.appendChild(html('span', 'where', n.id === ROOT ? label(n) + ' ' + t('newBranch') : label(n)));
    } else text.textContent = t('auto');
    $('cancel').hidden = !n;
    $('del').hidden = !(n && n.id !== ROOT && document.body.className === 'full');
    if (armed && armed !== picked) disarm();
  }

  // Thread: on the side panel or full screen, the path from the start to the current box;
  // in the conversation, the current box only
  function renderThread() {
    var box = $('thread'), full = document.body.className === 'full';
    box.textContent = '';
    var path = pathTo(current()).filter(function (n) { return n.id !== ROOT; });
    if (!full) path = path.slice(-1);
    path.forEach(function (n, i) {
      if (i > 0) box.appendChild(html('div', 'down', '↓'));
      var card = html('article', 'exchange' + (i === path.length - 1 ? ' current' : ''));
      card.appendChild(html('p', 'kw', label(n)));
      card.appendChild(html('p', 'q', n.q || ''));
      card.appendChild(html('p', 'a', n.a || ''));
      box.appendChild(card);
    });
    if (full && path.length) requestAnimationFrame(function () { var cur = box.querySelector('.current'); if (cur) cur.scrollIntoView({ block: 'nearest' }); });
  }

  // ---------- View: fit, pan, zoom (pan and zoom on the side panel or full screen only) ----------
  function applyView() {
    var layer = $('layer');
    if (layer) layer.setAttribute('transform', 'translate(' + view.x + ',' + view.y + ') scale(' + view.k + ')');
  }
  function bounds() {
    var xs = [], ys = [];
    for (var id in pos) { xs.push(pos[id].x); ys.push(pos[id].y); }
    var flag = picked ? FLAG_GAP + FLAG_H : 0;   // room for the flag above the top row
    return { x0: Math.min.apply(null, xs) - W / 2 - MARGIN, x1: Math.max.apply(null, xs) + W / 2 + MARGIN,
      y0: Math.min.apply(null, ys) - H / 2 - MARGIN - flag, y1: Math.max.apply(null, ys) + H / 2 + MARGIN };
  }
  function fit() {
    if (!tree) return;
    var b = bounds(), map = $('map'), full = document.body.className === 'full';
    var w = map.clientWidth || 1;
    if (!full) {                                // in the conversation: the whole tree fitted to the width
      var k = Math.min(1, w / (b.x1 - b.x0));
      map.style.height = Math.min(INLINE_MAP_MAX, Math.ceil((b.y1 - b.y0) * k)) + 'px';
    } else map.style.height = '';
    var h = map.clientHeight || 1;
    view.k = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0), ZOOM_FIT_MAX);
    view.x = (w - (b.x0 + b.x1) * view.k) / 2;
    view.y = (h - (b.y0 + b.y1) * view.k) / 2;
    applyView();
    mapSize = { w: w, h: h };
    resize();
  }
  // When the map changes size (the thread below it grew, the panel was resized), keeps its middle in place
  function syncMapSize() {
    var m = $('map'), w = m.clientWidth, h = m.clientHeight;
    if (mapSize && tree && document.body.className === 'full') {
      view.x += (w - mapSize.w) / 2;
      view.y += (h - mapSize.h) / 2;
      applyView();
    }
    mapSize = { w: w, h: h };
  }
  function keepInView(id) {                     // centres a box that is outside the map (side panel or full screen)
    var p = pos[id], m = $('map');
    if (!p || document.body.className !== 'full') return;
    var x = p.x * view.k + view.x, y = p.y * view.k + view.y, edge = (W / 2) * view.k;
    if (x < edge || x > m.clientWidth - edge || y < edge || y > m.clientHeight - edge) {
      view.x = m.clientWidth / 2 - p.x * view.k;
      view.y = m.clientHeight / 2 - p.y * view.k;
      applyView();
    }
  }
  function zoomAround(cx, cy, factor) {         // zoom while keeping point (cx, cy) fixed
    var k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, view.k * factor)), f = k / view.k;
    view.x = cx - (cx - view.x) * f;
    view.y = cy - (cy - view.y) * f;
    view.k = k;
  }
  var pointers = {}, start = null, pinch = null;
  var dist = function (a, b) { return Math.hypot(a.x - b.x, a.y - b.y); };
  var local = function (e) { var r = $('map').getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  $('map').addEventListener('pointerdown', function (e) {
    wake();
    var g = e.target.closest && e.target.closest('[data-id]');
    pointers[e.pointerId] = local(e);
    var ids = Object.keys(pointers);
    if (ids.length === 1) start = { p: local(e), id: g ? g.getAttribute('data-id') : null, moved: false };
    if (ids.length === 2) { pinch = { d: dist(pointers[ids[0]], pointers[ids[1]]) }; if (start) start.moved = true; }
    if (document.body.className === 'full') $('map').setPointerCapture(e.pointerId);
  });
  $('map').addEventListener('pointermove', function (e) {
    var before = pointers[e.pointerId];
    if (!before) return;
    var after = local(e), ids = Object.keys(pointers);
    pointers[e.pointerId] = after;
    if (start && dist(after, start.p) > TAP) start.moved = true;
    if (document.body.className !== 'full') return;
    if (ids.length === 1) { view.x += after.x - before.x; view.y += after.y - before.y; }
    else if (ids.length === 2 && pinch) {
      var a = pointers[ids[0]], b = pointers[ids[1]], d = dist(a, b);
      zoomAround((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch.d);
      pinch.d = d;
    }
    applyView();
  });
  function release(e) {
    if (!pointers[e.pointerId]) return;
    delete pointers[e.pointerId];
    if (Object.keys(pointers).length < 2) pinch = null;
    if (!Object.keys(pointers).length) {
      if (start && !start.moved && start.id) pick(start.id);
      start = null;
    }
  }
  $('map').addEventListener('pointerup', release);
  $('map').addEventListener('pointercancel', release);
  $('map').addEventListener('wheel', function (e) {
    if (document.body.className !== 'full') return;
    e.preventDefault();
    var p = local(e);
    zoomAround(p.x, p.y, Math.exp(-e.deltaY * WHEEL));
    applyView();
  }, { passive: false });
  $('fit').addEventListener('click', fit);
  $('expand').addEventListener('click', function () {   // must follow a tap: the assistant refuses it otherwise
    request('ui/request-display-mode', { mode: 'fullscreen' }).then(function (r) {
      if (r && r.mode) applyContext({ displayMode: r.mode });
    }, function () {});
  });
  window.addEventListener('resize', function () { if (tree) fit(); });

  // ---------- Start ----------
  chosen = storedLang();
  applyLang();
  request('ui/initialize', { appInfo: { name: 'Ramifai tree', version: '0.6.0' },
    appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] }, protocolVersion: PROTOCOL })
    .then(function (r) {
      ready = true;
      hostCaps = (r && r.hostCapabilities) || {};
      applyContext((r && r.hostContext) || {});
      notify('ui/notifications/initialized');
      resize();
      if (window.ResizeObserver) {
        new ResizeObserver(resize).observe(document.body);
        new ResizeObserver(function () { if (tree) syncMapSize(); }).observe($('map'));
      }
    });
})();
</script>
</body>
</html>`;
