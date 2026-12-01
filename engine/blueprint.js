'use strict';
// Blueprint relevance of a symbol: what does the C++ code say (U-macros)? Which core redirects
// does a new name need? How should the result of the asset scan be judged?
const { T } = require('./i18n');
const path = require('path');
const { stripPrefix, linkedFunctions } = require('./analyze');

const has = (macro, key) => !!macro && macro.specs.has(key.toLowerCase());
const meta = (macro, key) => !!macro && macro.meta.has(key.toLowerCase());

function classBlueprintable(P, name) {
  // Blueprintable/NotBlueprintable are inherited; actor classes are Blueprint-capable by default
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
  if (sym.kind === 'file') return { level: 'none', facts: require('./files').fileFacts(sym), reflected: false, isFile: true };
  if (sym.kind === 'module') return { level: 'reflected', facts: require('./modules').moduleFacts(P, sym), reflected: true, isModule: true };
  if (sym.kind === 'param' || sym.kind === 'local') {
    if (sym.kind === 'param') {
      const fns = [sym.scope.fn].concat(linkedFunctions(P, sym.scope.fn));
      const um = fns.map((f) => f.macro).find((x) => x && x.name === 'UFUNCTION');
      if (um && (has(um, 'BlueprintCallable') || has(um, 'BlueprintPure') || has(um, 'BlueprintImplementableEvent') || has(um, 'BlueprintNativeEvent'))) {
        up('blueprint'); facts.push({ tone: 'bp', text: T('Parameter of a Blueprint function: the name is the pin name in Blueprints. Connections to this pin are lost when renaming.') });
      } else if (um) { up('reflected'); facts.push({ tone: 'info', text: T('Parameter of a UFUNCTION that is not exposed to Blueprints.') }); }
    }
    return { level, facts, reflected: level !== 'none' };
  }
  if (!m) {
    if (sym.kind === 'delegate' && sym.rootDecl && sym.rootDecl.dynamic) {
      up('reflected');
      const used = [];
      for (const recs of P.members.values()) for (const r of recs) if (r.kind === 'variable' && r.type && r.type.core === sym.name && r.macro && (has(r.macro, 'BlueprintAssignable') || has(r.macro, 'BlueprintCallable'))) used.push(r.owner + '::' + r.name);
      if (used.length) { up('blueprint'); facts.push({ tone: 'bp', text: (T('Dynamic delegate, bindable in Blueprints via') + ' ') + used.slice(0, 3).join(', ') + '.' }); }
      else facts.push({ tone: 'info', text: T('Dynamic delegate (visible to reflection), but not exposed anywhere via BlueprintAssignable.') });
    }
    return { level, facts, reflected: level !== 'none' };
  }
  up('reflected');
  switch (sym.kind) {
    case 'function': {
      if (has(m, 'BlueprintImplementableEvent')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintImplementableEvent: the function is implemented as an event in Blueprints.') }); }
      if (has(m, 'BlueprintNativeEvent')) { up('blueprint'); facts.push({ tone: 'bp', text: (T('BlueprintNativeEvent: Blueprints can override the function. The C++ variant') + ' ') + sym.name + T('_Implementation is renamed as well.') }); }
      if (has(m, 'BlueprintCallable')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintCallable: callable as a node in Blueprint graphs.') }); }
      if (has(m, 'BlueprintPure')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintPure: usable as a node without execution pin in Blueprint graphs.') }); }
      if (has(m, 'CallInEditor')) { up('editor'); facts.push({ tone: 'info', text: T('CallInEditor: appears as a button in the Details panel.') }); }
      if (has(m, 'Exec')) facts.push({ tone: 'warn', text: T('Exec: the function name is also a console command. Anyone typing it or using it in scripts needs the new name.') });
      if (has(m, 'Server') || has(m, 'Client') || has(m, 'NetMulticast')) facts.push({ tone: 'info', text: T('RPC: the variants _Implementation') + (has(m, 'WithValidation') ? (' ' + T('and _Validate')) : '') + (' ' + T('are renamed as well.')) });
      if (has(m, 'BlueprintGetter') || has(m, 'BlueprintSetter')) up('blueprint');
      if (level === 'reflected') facts.push({ tone: 'info', text: T('UFUNCTION not exposed to Blueprints: reachable via reflection (delegates, timers by name), but not a Blueprint node.') });
      const iface = P.interfaceTwin(sym.root);
      if (iface) facts.push({ tone: 'info', text: (T('Interface function: calls via') + ' ') + sym.root + '::Execute_' + sym.name + (' ' + T('are renamed as well.')) });
      break;
    }
    case 'variable': {
      if (meta(m, 'BindWidget') || meta(m, 'BindWidgetOptional') || meta(m, 'BindWidgetAnim') || meta(m, 'BindWidgetAnimOptional')) {
        up('blueprint'); facts.push({ tone: 'warn', text: T('BindWidget: the widget in the Widget Blueprint must have exactly the same name as this variable. After renaming it has to be renamed there too – a core redirect does not help here.') });
      }
      if (has(m, 'BlueprintReadWrite')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintReadWrite: readable and writable in Blueprint graphs (Get/Set nodes).') }); }
      else if (has(m, 'BlueprintReadOnly')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintReadOnly: readable in Blueprint graphs (Get node).') }); }
      if (has(m, 'BlueprintAssignable') || has(m, 'BlueprintCallable')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintAssignable: Blueprints can bind to this delegate.') }); }
      const edit = ['EditAnywhere', 'EditDefaultsOnly', 'EditInstanceOnly', 'VisibleAnywhere', 'VisibleDefaultsOnly', 'VisibleInstanceOnly'].find((k) => has(m, k));
      if (edit) { up('editor'); facts.push({ tone: /^Edit/.test(edit) ? 'warn' : 'info', text: edit + ': ' + (/^Edit/.test(edit) ? T('Values set in the editor are stored under this name in Blueprint defaults and levels. Without a core redirect they are lost.') : T('Visible in the Details panel.')) }); }
      if (has(m, 'SaveGame')) facts.push({ tone: 'warn', text: T('SaveGame: existing save games only know the old name.') });
      if (has(m, 'Config') || has(m, 'GlobalConfig')) facts.push({ tone: 'warn', text: T('Config: the name is the key in the .ini files and has to be changed there.') });
      if (has(m, 'Interp')) facts.push({ tone: 'warn', text: T('Interp: Sequencer tracks refer to this property by name.') });
      if (has(m, 'ReplicatedUsing')) facts.push({ tone: 'info', text: (T('Replicated with') + ' ') + m.specs.get('replicatedusing').value + (' ' + T('(stays unchanged unless you rename that function separately).')) });
      if (level === 'reflected' && !facts.length) facts.push({ tone: 'info', text: T('UPROPERTY without specifiers: serialised and tracked by garbage collection, but not visible in Blueprints.') });
      break;
    }
    case 'class': case 'interface': {
      const name = sym.kind === 'interface' ? sym.variants[0].text : sym.name;
      if (sym.kind === 'interface') {
        if (meta(m, 'CannotImplementInterfaceInBlueprint')) facts.push({ tone: 'info', text: T('Interface that can only be implemented in C++.') });
        else { up('blueprint'); facts.push({ tone: 'bp', text: T('UINTERFACE: Blueprints can implement this interface and call its functions.') }); }
      } else {
        const b = classBlueprintable(P, name);
        if (b.value === true) { up('blueprint'); facts.push({ tone: 'bp', text: b.inherited ? (T('Inherits from') + ' ') + b.via + T(': Blueprints can use this class as a parent class.') : 'Blueprintable' + (b.via !== name ? (' ' + T('(inherited from') + ' ') + b.via + ')' : '') + T(': Blueprints can derive from this class.') }); }
        if (has(m, 'BlueprintType')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintType: usable as a variable type in Blueprints.') }); }
        if (meta(m, 'BlueprintSpawnableComponent')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintSpawnableComponent: can be added as a component in Blueprints.') }); }
        if (level === 'reflected') facts.push({ tone: 'info', text: T('UCLASS: assets and levels can reference the class even without Blueprint exposure.') });
      }
      facts.push({ tone: 'warn', text: T('Assets store the class name without its prefix (') + stripPrefix(name) + T('). Without a core redirect, derived Blueprints and placed instances can no longer be loaded.') });
      break;
    }
    case 'struct':
      if (has(m, 'BlueprintType')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintType: usable as a variable type, in DataTables and as a pin in Blueprints.') }); }
      else facts.push({ tone: 'info', text: T('USTRUCT without BlueprintType: serialised, but not selectable in Blueprint graphs.') });
      break;
    case 'enum':
      if (has(m, 'BlueprintType')) { up('blueprint'); facts.push({ tone: 'bp', text: T('BlueprintType: usable as a variable type and in Switch nodes.') }); }
      else facts.push({ tone: 'info', text: T('UENUM without BlueprintType.') });
      break;
    case 'enumValue':
      if (has(m, 'BlueprintType')) { up('blueprint'); facts.push({ tone: 'bp', text: T('Value of a Blueprint enum: appears in dropdowns and Switch nodes. Stored values use the name.') }); }
      else facts.push({ tone: 'info', text: T('Value of a UENUM: stored properties use the name.') });
      break;
    default: break;
  }
  return { level, facts, reflected: true };
}

function iniPathFor(P) {
  if (!P.projectRoot) return null;
  return path.join(P.projectRoot, 'Config', P.isPlugin ? 'Default' + P.projectName + '.ini' : 'DefaultEngine.ini');
}

// Core redirect for the new name. Syntax as in Epic's "Core Redirects" documentation.
function redirectFor(P, sym, newName) {
  if (sym.kind === 'module') return require('./modules').moduleRedirect(P, sym, newName);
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
      if (sym.macro && (sym.macro.meta.has('bindwidget') || sym.macro.meta.has('bindwidgetoptional'))) note = T('With BindWidget, the widget in the Widget Blueprint has to be renamed as well.');
      break;
    case 'function':
      type = 'FunctionRedirects'; line = '+FunctionRedirects=(OldName=' + q(pre + stripPrefix(sym.root) + '.' + sym.name) + ',NewName=' + q(pre + stripPrefix(sym.root) + '.' + newName) + ')'; break;
    case 'delegate':
      type = 'FunctionRedirects';
      line = '+FunctionRedirects=(OldName=' + q(pre + stripPrefix(sym.name) + '__DelegateSignature') + ',NewName=' + q(pre + stripPrefix(newName) + '__DelegateSignature') + ')';
      note = T('Redirect for the delegate signature. Please check bound events once in the editor.');
      break;
    default: return null;
  }
  return { type, line, note, iniPath: iniPathFor(P), module: mod };
}

// What do we look for in the assets?
function assetQuery(P, sym) {
  if (sym.kind === 'module') return require('./modules').moduleAssetQuery(sym);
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
  if (exp.isModule) return require('./modules').moduleVerdict(exp, scan);
  if (exp.isFile) return { level: 'none', title: T('Blueprints do not need to be adjusted'), text: T('Only file names and #include lines change. Class and member names stay as they are.') };
  if (exp.isValue) return { level: 'none', title: T('Blueprints do not need to be adjusted'), text: T('A value in the C++ code changes. References in Blueprints work by name, not by this value.') };
  if (exp.level === 'none') return { level: 'none', title: T('Invisible to Blueprints'), text: T('Plain C++ without a U-macro. Blueprints and assets cannot use this symbol.') };
  const open = exp.level === 'blueprint' ? T('Exposed to Blueprints') : exp.level === 'editor' ? T('Visible in the editor') : T('Visible to reflection');
  if (!scan) return { level: 'pending', title: open, text: T('The asset check shows whether assets actually use the symbol.') };
  if (!scan.available) return { level: exp.level === 'blueprint' ? 'likely' : 'possible', title: open + T(', usage could not be checked'), text: T('No Content folder was found. Choose a folder inside an Unreal project (.uproject) so the assets can be checked.') };
  const hi = scan.hits.filter((h) => h.level === 'high').length, mid = scan.hits.filter((h) => h.level === 'medium').length, lo = scan.hits.filter((h) => h.level === 'low').length;
  if (hi) return { level: 'certain', title: hi === 1 ? T('Almost certainly used in 1 asset') : T('Almost certainly used in {0} assets', hi), text: T('Name, class and module appear together in the name table. These assets need to know the new name – via core redirect or by adjusting them in the editor.') };
  if (mid) return { level: 'likely', title: mid === 1 ? T('Probably used in 1 asset') : T('Probably used in {0} assets', mid), text: T('The name occurs in assets that also reference the module or the class.') };
  if (lo) return { level: 'possible', title: lo === 1 ? T('Possibly used in 1 asset') : T('Possibly used in {0} assets', lo), text: T('The name occurs in assets, but without a recognisable link to the class. It may be something else with the same name.') };
  return { level: 'clear', title: open + T(', but not found in any asset'), text: scan.total + (' ' + T('assets checked. None of them contains the name.')) };
}

module.exports = { exposure, redirectFor, assetQuery, verdict, iniPathFor };
