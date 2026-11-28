'use strict';
// Blueprint-Bezug eines Symbols: Was sagt der C++-Code (U-Makros)? Welche Core Redirects
// braucht ein neuer Name? Wie ist das Ergebnis des Asset-Scans zu bewerten?
const path = require('path');
const { stripPrefix, linkedFunctions } = require('./analyze');

const has = (macro, key) => !!macro && macro.specs.has(key.toLowerCase());
const meta = (macro, key) => !!macro && macro.meta.has(key.toLowerCase());

function classBlueprintable(P, name) {
  // Blueprintable/NotBlueprintable vererben sich; Actor-Klassen sind von Haus aus Blueprint-fähig
  for (const c of [name].concat(P.ancestors(name))) {
    const info = P.classes.get(c); if (!info || !info.macro) continue;
    if (has(info.macro, 'NotBlueprintable')) return { value: false, via: c };
    if (has(info.macro, 'Blueprintable')) return { value: true, via: c };
  }
  const eng = P.engineBases(name);
  const actorLike = eng.find((b) => /^A[A-Z]/.test(b) || /^U(ActorComponent|SceneComponent|UserWidget|AnimInstance|GameInstance|DataAsset|PrimaryDataAsset|BlueprintFunctionLibrary|CheatManager|SaveGame|[A-Za-z]*Component)$/.test(b));
  return actorLike ? { value: true, via: actorLike, inherited: true } : { value: null };
}

function exposure(P, sym) {
  const facts = []; // { tone: 'bp' | 'warn' | 'info', text }
  const m = sym.macro;
  let level = 'none';
  const up = (l) => { const order = ['none', 'reflected', 'editor', 'blueprint']; if (order.indexOf(l) > order.indexOf(level)) level = l; };

  if (sym.kind === 'value') return { level: 'none', facts: require('./values').valueFacts(sym), reflected: false, isValue: true };
  if (sym.kind === 'param' || sym.kind === 'local') {
    if (sym.kind === 'param') {
      const fns = [sym.scope.fn].concat(linkedFunctions(P, sym.scope.fn));
      const um = fns.map((f) => f.macro).find((x) => x && x.name === 'UFUNCTION');
      if (um && (has(um, 'BlueprintCallable') || has(um, 'BlueprintPure') || has(um, 'BlueprintImplementableEvent') || has(um, 'BlueprintNativeEvent'))) {
        up('blueprint'); facts.push({ tone: 'bp', text: 'Parameter einer Blueprint-Funktion: Der Name ist im Blueprint der Pin-Name. Verbindungen an diesem Pin gehen beim Umbenennen verloren.' });
      } else if (um) { up('reflected'); facts.push({ tone: 'info', text: 'Parameter einer UFUNCTION ohne Blueprint-Freigabe.' }); }
    }
    return { level, facts, reflected: level !== 'none' };
  }
  if (!m) {
    if (sym.kind === 'delegate' && sym.rootDecl && sym.rootDecl.dynamic) {
      up('reflected');
      const used = [];
      for (const recs of P.members.values()) for (const r of recs) if (r.kind === 'variable' && r.type && r.type.core === sym.name && r.macro && (has(r.macro, 'BlueprintAssignable') || has(r.macro, 'BlueprintCallable'))) used.push(r.owner + '::' + r.name);
      if (used.length) { up('blueprint'); facts.push({ tone: 'bp', text: 'Dynamischer Delegate, in Blueprints bindbar über ' + used.slice(0, 3).join(', ') + '.' }); }
      else facts.push({ tone: 'info', text: 'Dynamischer Delegate (für die Reflection sichtbar), aber nirgends per BlueprintAssignable freigegeben.' });
    }
    return { level, facts, reflected: level !== 'none' };
  }
  up('reflected');
  switch (sym.kind) {
    case 'function': {
      if (has(m, 'BlueprintImplementableEvent')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintImplementableEvent: Die Funktion wird in Blueprints als Event implementiert.' }); }
      if (has(m, 'BlueprintNativeEvent')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintNativeEvent: Blueprints können die Funktion überschreiben. Die C++-Variante ' + sym.name + '_Implementation wird mit umbenannt.' }); }
      if (has(m, 'BlueprintCallable')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintCallable: In Blueprint-Graphen als Knoten aufrufbar.' }); }
      if (has(m, 'BlueprintPure')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintPure: In Blueprint-Graphen als Knoten ohne Ausführungs-Pin verwendbar.' }); }
      if (has(m, 'CallInEditor')) { up('editor'); facts.push({ tone: 'info', text: 'CallInEditor: Erscheint als Schaltfläche im Details-Panel.' }); }
      if (has(m, 'Exec')) facts.push({ tone: 'warn', text: 'Exec: Der Funktionsname ist zugleich ein Konsolenbefehl. Wer ihn tippt oder in Skripten nutzt, braucht den neuen Namen.' });
      if (has(m, 'Server') || has(m, 'Client') || has(m, 'NetMulticast')) facts.push({ tone: 'info', text: 'RPC: Die Varianten _Implementation' + (has(m, 'WithValidation') ? ' und _Validate' : '') + ' werden mit umbenannt.' });
      if (has(m, 'BlueprintGetter') || has(m, 'BlueprintSetter')) up('blueprint');
      if (level === 'reflected') facts.push({ tone: 'info', text: 'UFUNCTION ohne Blueprint-Freigabe: per Reflection erreichbar (Delegates, Timer per Name), aber kein Blueprint-Knoten.' });
      const iface = P.interfaceTwin(sym.root);
      if (iface) facts.push({ tone: 'info', text: 'Interface-Funktion: Aufrufe über ' + sym.root + '::Execute_' + sym.name + ' werden mit umbenannt.' });
      break;
    }
    case 'variable': {
      if (meta(m, 'BindWidget') || meta(m, 'BindWidgetOptional') || meta(m, 'BindWidgetAnim') || meta(m, 'BindWidgetAnimOptional')) {
        up('blueprint'); facts.push({ tone: 'warn', text: 'BindWidget: Das Widget im Widget-Blueprint muss exakt so heißen wie diese Variable. Nach dem Umbenennen muss es dort ebenfalls umbenannt werden – ein Core Redirect hilft hier nicht.' });
      }
      if (has(m, 'BlueprintReadWrite')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintReadWrite: In Blueprint-Graphen les- und schreibbar (Get-/Set-Knoten).' }); }
      else if (has(m, 'BlueprintReadOnly')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintReadOnly: In Blueprint-Graphen lesbar (Get-Knoten).' }); }
      if (has(m, 'BlueprintAssignable') || has(m, 'BlueprintCallable')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintAssignable: Blueprints können sich an diesen Delegate binden.' }); }
      const edit = ['EditAnywhere', 'EditDefaultsOnly', 'EditInstanceOnly', 'VisibleAnywhere', 'VisibleDefaultsOnly', 'VisibleInstanceOnly'].find((k) => has(m, k));
      if (edit) { up('editor'); facts.push({ tone: /^Edit/.test(edit) ? 'warn' : 'info', text: edit + ': ' + (/^Edit/.test(edit) ? 'Im Editor eingestellte Werte sind in Blueprint-Defaults und Levels unter diesem Namen gespeichert. Ohne Core Redirect gehen sie verloren.' : 'Im Details-Panel sichtbar.') }); }
      if (has(m, 'SaveGame')) facts.push({ tone: 'warn', text: 'SaveGame: Vorhandene Spielstände kennen nur den alten Namen.' });
      if (has(m, 'Config') || has(m, 'GlobalConfig')) facts.push({ tone: 'warn', text: 'Config: Der Name ist der Schlüssel in den .ini-Dateien und muss dort angepasst werden.' });
      if (has(m, 'Interp')) facts.push({ tone: 'warn', text: 'Interp: Sequencer-Spuren verweisen per Name auf diese Eigenschaft.' });
      if (has(m, 'ReplicatedUsing')) facts.push({ tone: 'info', text: 'Repliziert mit ' + m.specs.get('replicatedusing').value + ' (bleibt unverändert, solange du die Funktion nicht separat umbenennst).' });
      if (level === 'reflected' && !facts.length) facts.push({ tone: 'info', text: 'UPROPERTY ohne Freigabe: wird serialisiert und von der Garbage Collection erfasst, ist in Blueprints aber nicht sichtbar.' });
      break;
    }
    case 'class': case 'interface': {
      const name = sym.kind === 'interface' ? sym.variants[0].text : sym.name;
      if (sym.kind === 'interface') {
        if (meta(m, 'CannotImplementInterfaceInBlueprint')) facts.push({ tone: 'info', text: 'Interface, das nur in C++ implementiert werden kann.' });
        else { up('blueprint'); facts.push({ tone: 'bp', text: 'UINTERFACE: Blueprints können dieses Interface implementieren und seine Funktionen aufrufen.' }); }
      } else {
        const b = classBlueprintable(P, name);
        if (b.value === true) { up('blueprint'); facts.push({ tone: 'bp', text: b.inherited ? 'Erbt von ' + b.via + ': Blueprints können diese Klasse als Elternklasse verwenden.' : 'Blueprintable' + (b.via !== name ? ' (geerbt von ' + b.via + ')' : '') + ': Blueprints können von dieser Klasse erben.' }); }
        if (has(m, 'BlueprintType')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintType: Als Variablentyp in Blueprints verwendbar.' }); }
        if (meta(m, 'BlueprintSpawnableComponent')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintSpawnableComponent: Lässt sich in Blueprints als Komponente hinzufügen.' }); }
        if (level === 'reflected') facts.push({ tone: 'info', text: 'UCLASS: Assets und Levels können die Klasse referenzieren, auch ohne Blueprint-Freigabe.' });
      }
      facts.push({ tone: 'warn', text: 'Assets speichern den Klassennamen ohne Präfix (' + stripPrefix(name) + '). Ohne Core Redirect lassen sich abgeleitete Blueprints und platzierte Instanzen nicht mehr laden.' });
      break;
    }
    case 'struct':
      if (has(m, 'BlueprintType')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintType: Als Variablentyp, in DataTables und als Pin in Blueprints verwendbar.' }); }
      else facts.push({ tone: 'info', text: 'USTRUCT ohne BlueprintType: wird serialisiert, ist in Blueprint-Graphen aber nicht wählbar.' });
      break;
    case 'enum':
      if (has(m, 'BlueprintType')) { up('blueprint'); facts.push({ tone: 'bp', text: 'BlueprintType: Als Variablentyp und in Switch-Knoten verwendbar.' }); }
      else facts.push({ tone: 'info', text: 'UENUM ohne BlueprintType.' });
      break;
    case 'enumValue':
      if (has(m, 'BlueprintType')) { up('blueprint'); facts.push({ tone: 'bp', text: 'Wert eines Blueprint-Enums: erscheint in Auswahllisten und Switch-Knoten. Gespeicherte Werte verwenden den Namen.' }); }
      else facts.push({ tone: 'info', text: 'Wert eines UENUM: gespeicherte Eigenschaften verwenden den Namen.' });
      break;
    default: break;
  }
  return { level, facts, reflected: true };
}

function iniPathFor(P) {
  if (!P.projectRoot) return null;
  return path.join(P.projectRoot, 'Config', P.isPlugin ? 'Default' + P.projectName + '.ini' : 'DefaultEngine.ini');
}

// Core Redirect für den neuen Namen. Syntax laut Epic-Dokumentation "Core Redirects".
function redirectFor(P, sym, newName) {
  const exp = exposure(P, sym);
  if (!exp.reflected || !sym.rootDecl) return null;
  const mod = P.moduleOf(sym.rootDecl.file);
  const pre = mod ? '/Script/' + mod + '.' : '';
  const q = (s) => '"' + s + '"';
  let line = null, note = null, type = null;
  switch (sym.kind) {
    case 'class': case 'interface': {
      const o = stripPrefix(sym.kind === 'interface' ? sym.variants[1].text : sym.name), n = stripPrefix(newName);
      type = 'ClassRedirects'; line = '+ClassRedirects=(OldName=' + q(pre + o) + ',NewName=' + q(pre + n) + ')'; break;
    }
    case 'struct':
      type = 'StructRedirects'; line = '+StructRedirects=(OldName=' + q(pre + stripPrefix(sym.name)) + ',NewName=' + q(pre + stripPrefix(newName)) + ')'; break;
    case 'enum':
      type = 'EnumRedirects'; line = '+EnumRedirects=(OldName=' + q(pre + sym.name) + ',NewName=' + q(pre + newName) + ')'; break;
    case 'enumValue':
      type = 'EnumRedirects'; line = '+EnumRedirects=(OldName=' + q(pre + sym.owner) + ',ValueChanges=((' + q(sym.name) + ',' + q(newName) + ')))'; break;
    case 'variable':
      type = 'PropertyRedirects'; line = '+PropertyRedirects=(OldName=' + q(pre + stripPrefix(sym.root) + '.' + sym.name) + ',NewName=' + q(pre + stripPrefix(sym.root) + '.' + newName) + ')';
      if (sym.macro && (sym.macro.meta.has('bindwidget') || sym.macro.meta.has('bindwidgetoptional'))) note = 'Bei BindWidget muss zusätzlich das Widget im Widget-Blueprint umbenannt werden.';
      break;
    case 'function':
      type = 'FunctionRedirects'; line = '+FunctionRedirects=(OldName=' + q(pre + stripPrefix(sym.root) + '.' + sym.name) + ',NewName=' + q(pre + stripPrefix(sym.root) + '.' + newName) + ')'; break;
    case 'delegate':
      type = 'FunctionRedirects';
      line = '+FunctionRedirects=(OldName=' + q(pre + stripPrefix(sym.name) + '__DelegateSignature') + ',NewName=' + q(pre + stripPrefix(newName) + '__DelegateSignature') + ')';
      note = 'Redirect für die Delegate-Signatur. Bitte gebundene Events im Editor einmal prüfen.';
      break;
    default: return null;
  }
  return { type, line, note, iniPath: iniPathFor(P), module: mod };
}

// Wonach wird in den Assets gesucht?
function assetQuery(P, sym) {
  const exp = exposure(P, sym);
  if (!exp.reflected || !sym.rootDecl || sym.kind === 'param' || sym.kind === 'local') return null;
  const mod = P.moduleOf(sym.rootDecl.file);
  const q = { names: [], owners: [], script: mod ? '/Script/' + mod : null, weak: [] };
  switch (sym.kind) {
    case 'class': case 'struct': q.names.push(stripPrefix(sym.name)); break;
    case 'interface': q.names.push(stripPrefix(sym.variants[1].text)); break;
    case 'enum': q.names.push(sym.name); break;
    case 'enumValue': q.names.push(sym.owner + '::' + sym.name); q.weak.push(sym.name); q.owners.push(sym.owner); break;
    case 'delegate': q.names.push(stripPrefix(sym.name) + '__DelegateSignature'); break;
    case 'function': case 'variable':
      q.names.push(sym.name);
      for (const c of sym.family) q.owners.push(stripPrefix(c));
      break;
    default: return null;
  }
  return q;
}

function verdict(exp, scan) {
  if (exp.isValue) return { level: 'none', title: 'Blueprints müssen nicht angepasst werden', text: 'Geändert wird ein Wert im C++-Code. Verweise in Blueprints laufen über Namen, nicht über diesen Wert.' };
  if (exp.level === 'none') return { level: 'none', title: 'Für Blueprints unsichtbar', text: 'Reines C++ ohne U-Makro. Blueprints und Assets können dieses Symbol nicht verwenden.' };
  const open = exp.level === 'blueprint' ? 'Für Blueprints freigegeben' : exp.level === 'editor' ? 'Im Editor sichtbar' : 'Für die Reflection sichtbar';
  if (!scan) return { level: 'pending', title: open, text: 'Ob Assets das Symbol tatsächlich verwenden, zeigt die Asset-Prüfung.' };
  if (!scan.available) return { level: exp.level === 'blueprint' ? 'likely' : 'possible', title: open + ', Nutzung nicht prüfbar', text: 'Es wurde kein Content-Ordner gefunden. Wähle einen Ordner innerhalb eines Unreal-Projekts (.uproject), damit die Assets geprüft werden können.' };
  const hi = scan.hits.filter((h) => h.level === 'high').length, mid = scan.hits.filter((h) => h.level === 'medium').length, lo = scan.hits.filter((h) => h.level === 'low').length;
  if (hi) return { level: 'certain', title: 'Sehr sicher in ' + hi + (hi === 1 ? ' Asset' : ' Assets') + ' verwendet', text: 'Name, Klasse und Modul stehen gemeinsam in der Namenstabelle. Diese Assets müssen den neuen Namen kennen – per Core Redirect oder durch Anpassen im Editor.' };
  if (mid) return { level: 'likely', title: 'Vermutlich in ' + mid + (mid === 1 ? ' Asset' : ' Assets') + ' verwendet', text: 'Der Name kommt in Assets vor, die auch das Modul oder die Klasse referenzieren.' };
  if (lo) return { level: 'possible', title: 'Möglicherweise in ' + lo + (lo === 1 ? ' Asset' : ' Assets') + ' verwendet', text: 'Der Name kommt in Assets vor, allerdings ohne erkennbaren Bezug zur Klasse. Es kann auch etwas Gleichnamiges sein.' };
  return { level: 'clear', title: open + ', aber in keinem Asset gefunden', text: scan.total + ' Assets geprüft. Kein Asset enthält den Namen.' };
}

module.exports = { exposure, redirectFor, assetQuery, verdict, iniPathFor };
