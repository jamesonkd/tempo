// The patch these conditions were last checked against. Change it with the list below.
export const UNLOCK_PATCH = "19.1";

// Champions that start locked in Set 19 and what unlocks each: the conditions for patch 19.1.
const BY_NAME = {
  Kobuko: "Field a 2-star Ziggs holding 1 item in combat.",
  Ashe: "Field a Beach Pop champion holding 2 items in combat.",
  Lulu: "Have your Hyperpop champions cast 10 times while Hyperpop is active.",
  Samira: "Field a Classical, Renegade or Trickshot champion holding 2 items in combat.",
  Seraphine: "Reroll 4 times before the stage 2 carousel.",
  Tristana: "Get 5 kills while Hyperpop is active.",
  Evelynn: "Field 3 unique K/DA or Renegade champions in combat.",
  Tibbers: "Have a 2-star Annie holding 1 item.",
  Alistar: "Level 7+: field a Caster or Marksman holding a Chain Vest in combat.",
  Alune: "Level 7+: field 4 unique Heartsteel or Prodigy champions in combat.",
  Jinx: "Level 7+: field an Ionic Spark or Hitmaker champion holding 3 items in combat.",
  Kayle: "Level 7+: field 4 unique Pentakill or Swiftstriker champions in combat.",
  Thresh: "Have enemies spend 275 seconds Captivated by Classical.",
  Vayne: "Level 7+: field 5 unique star levels of Rock or Trickshot champions in combat.",
  Wukong: "Have your allies deal 25,000 damage while you field Xayah.",
  Yasuo: "Level 7+: field 6 unique star levels of True Damage or Slayer champions in combat.",
  Zac: "Level 7+: field 5 unique Beach Pop or Juggernaut champions in combat.",
  Aphelios: "Have a 2-star Alune or Yone.",
  Gwen: "Have Ionic Spark fans cheer 250 times.",
  Janna: "Earn 25 interest while you field Xayah.",
  "Lee Sin": "Deal 40 player damage while you field Xayah.",
  Mordekaiser: "Field 9 unique star levels of Pentakill in combat.",
  Pyke: "Level 7+: have 85 or more gold at the end of a combat.",
  Taliyah: "Field a champion of each cost in combat, starting on a Beach Pop hex.",
  Teemo: "Collect 900 Hyperpop Hype.",
  Vladimir: "Level 8+: field only 1 champion in your two front rows in combat.",
  "Baron Nashor": "Collect all 5 members of his ensemble with Malzahar, and deal 60,000 damage with your strongest Malzahar.",
  Rakan: "Level 8+: win 4 combats in a row, or lose 3 in a row.",
  Smeech: "Level 9+: field 9 or more non-unique traits in combat.",
  Sona: "At level 10+, have your Collab champions become inspired 20 times in player combat.",
};

// The two Akalis share a name, so they are told apart by id. Each can be unlocked only while the other is locked.
const BY_ID = {
  DA_AkaliKDA19: "Field 12 unique star levels of K/DA in combat, while True Damage Akali is still locked.",
  DA_Akali_TrueDamage19: "Earn 320 True Damage Bling, while K/DA Akali is still locked.",
};

export function unlockOf(id, name) {
  return BY_ID[id] ?? BY_NAME[name] ?? null;
}
