'use strict';
// Erzeugt die Platzhalter-Assets des Beispielprojekts. Es sind KEINE echten Unreal-Assets:
// Sie enthalten nur einen Datei-Kopf und eine Namenstabelle im Unreal-Format, damit sich die
// Blueprint-Erkennung ohne Engine ausprobieren und testen lässt.
const fs = require('fs');
const path = require('path');

function asset(names) {
  const parts = [];
  const head = Buffer.alloc(64);
  head.writeUInt32LE(0x9E2A83C1, 0); head.writeInt32LE(-8, 4); head.writeInt32LE(864, 8); head.writeInt32LE(522, 12); head.writeInt32LE(1012, 16);
  parts.push(head);
  const none = Buffer.from('None\0', 'latin1'); const l = Buffer.alloc(4); l.writeInt32LE(none.length, 0);
  parts.push(l, none, Buffer.alloc(40, 7));
  for (const n of names) {
    const s = Buffer.from(n + '\0', 'latin1'); const len = Buffer.alloc(4); len.writeInt32LE(s.length, 0);
    const hash = Buffer.alloc(4); hash.writeUInt16LE((n.length * 7919) & 0xFFFF, 0); hash.writeUInt16LE((n.length * 104729) & 0xFFFF, 2);
    parts.push(len, s, hash);
  }
  parts.push(Buffer.alloc(256, 0xAB));
  return Buffer.concat(parts);
}

const base = ['/Script/CoreUObject', '/Script/Engine', 'None', 'ObjectProperty', 'FloatProperty', 'BoolProperty', 'Class', 'Package'];
const bp = ['BlueprintGeneratedClass', 'Blueprint', 'EventGraph', 'K2Node_CallFunction', 'K2Node_VariableGet', 'K2Node_Event', 'EdGraph'];
const files = {
  'Blueprints/BP_DemoCharacter.uasset': base.concat(bp, ['/Script/DemoProject', '/Game/Blueprints/BP_DemoCharacter', 'DemoCharacter', 'BP_DemoCharacter_C',
    'AttackDamage', 'AttackRange', 'OnAttackLanded', 'Attack', 'CalculateDamage', 'HealthComp', 'HealthComponent', 'ApplyDamage', 'GetHealthPercent',
    'Health', 'OnHealthChanged', 'OnHealthChanged__DelegateSignature', 'EDemoState', 'EDemoState::Dead', 'EDemoState::Fighting', 'DamageInfo', 'Amount', 'bIsCritical']),
  'Blueprints/BP_Enemy.uasset': base.concat(bp, ['/Script/DemoProject', '/Game/Blueprints/BP_Enemy', 'DemoEnemy', 'BP_Enemy_C', 'Taunt', 'AggroRadius',
    'Interact', 'GetPrompt', 'Interactable', 'Team', 'AttackDamage']),
  'UI/WBP_HUD.uasset': base.concat(['WidgetBlueprintGeneratedClass', 'WidgetBlueprint', 'WidgetTree', 'ProgressBar', 'TextBlock', '/Script/UMG', '/Script/DemoProject',
    '/Game/UI/WBP_HUD', 'DemoHUDWidget', 'WBP_HUD_C', 'HealthBar', 'StateLabel', 'Refresh']),
  'Maps/Arena.umap': base.concat(['World', 'Level', 'PersistentLevel', '/Script/DemoProject', '/Game/Maps/Arena', 'DemoTurret', 'Health', 'Targets', 'DemoGameMode']),
  'Data/DT_Balance.uasset': base.concat(['DataTable', 'RowStruct', '/Game/Data/DT_Balance', 'Health', 'Amount', 'Armor']),
};
module.exports = { asset };
if (require.main === module) {
  const root = path.join(__dirname, 'DemoProject', 'Content');
  for (const [rel, names] of Object.entries(files)) {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, asset(names));
  }
  console.log('Beispiel-Assets erzeugt in', root);
}
