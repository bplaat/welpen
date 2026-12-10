/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Static game data: units, buildings, technologies and ages.

export const TILE = 32;
export type Res = 'food' | 'wood' | 'gold' | 'stone';
export const RES: Res[] = ['food', 'wood', 'gold', 'stone'];
export type Cost = Partial<Record<Res, number>>;
export const AGES = ['Dark Age', 'Feudal Age', 'Castle Age', 'Imperial Age'];

export type Tag =
    | 'villager'
    | 'infantry'
    | 'archer'
    | 'cavalry'
    | 'siege'
    | 'monk'
    | 'building'
    | 'animal'
    | 'ship'
    | 'trade';

export type UnitKind =
    | 'villager'
    | 'militia'
    | 'spearman'
    | 'archer'
    | 'skirmisher'
    | 'scout'
    | 'knight'
    | 'ram'
    | 'mangonel'
    | 'monk'
    | 'longbow'
    | 'throwing_axeman'
    | 'teutonic_knight'
    | 'mangudai'
    | 'wolf'
    | 'fishing_ship'
    | 'transport_ship'
    | 'galley'
    | 'fire_ship'
    | 'trebuchet'
    | 'cavalry_archer'
    | 'cataphract'
    | 'samurai'
    | 'war_elephant'
    | 'berserk'
    | 'longboat'
    | 'trade_cart'
    | 'trade_cog';

export type BldKind =
    | 'town_center'
    | 'house'
    | 'mill'
    | 'lumber_camp'
    | 'mining_camp'
    | 'farm'
    | 'barracks'
    | 'archery_range'
    | 'stable'
    | 'blacksmith'
    | 'tower'
    | 'palisade'
    | 'stone_wall'
    | 'siege_workshop'
    | 'monastery'
    | 'castle'
    | 'wonder'
    | 'market'
    | 'dock'
    | 'palisade_gate'
    | 'gate'
    | 'university';

export interface UnitDef {
    name: string;
    desc: string;
    hp: number;
    atk: number;
    range: number; // tiles, 0 = melee
    minRange?: number;
    reload: number; // seconds
    ma: number; // melee armor
    pa: number; // pierce armor
    speed: number; // px / s
    los: number; // tiles
    cost: Cost;
    time: number; // seconds
    age: number;
    from: BldKind | null;
    tag: Tag;
    also?: Tag; // second class for upgrades (cavalry archers also count as archers)
    civ?: string; // only this civilization can train it
    shots?: number; // arrows per volley
    radius: number;
    bonus?: Partial<Record<Tag | UnitKind, number>>;
    projectile?: 'arrow' | 'stone' | 'axe';
    melee?: boolean; // projectile that deals melee damage
    splash?: number; // px
    naval?: boolean; // moves on water
    cargo?: number; // transport capacity
    trade?: boolean; // carries goods between markets (or docks) for gold
}

export const UNITS: Record<UnitKind, UnitDef> = {
    villager: {
        name: 'Villager',
        desc: 'Gathers resources, builds and repairs.',
        hp: 25,
        atk: 3,
        range: 0,
        reload: 2,
        ma: 0,
        pa: 1,
        speed: 62,
        los: 4,
        cost: { food: 50 },
        time: 13,
        age: 0,
        from: 'town_center',
        tag: 'villager',
        radius: 7,
    },
    militia: {
        name: 'Militia',
        desc: 'Sturdy sword infantry.',
        hp: 40,
        atk: 4,
        range: 0,
        reload: 2,
        ma: 0,
        pa: 1,
        speed: 56,
        los: 4,
        cost: { food: 60, gold: 20 },
        time: 14,
        age: 0,
        from: 'barracks',
        tag: 'infantry',
        radius: 7,
        bonus: { building: 2 },
    },
    spearman: {
        name: 'Spearman',
        desc: 'Cheap infantry. Strong vs cavalry.',
        hp: 45,
        atk: 3,
        range: 0,
        reload: 3,
        ma: 0,
        pa: 0,
        speed: 60,
        los: 4,
        cost: { food: 35, wood: 25 },
        time: 12,
        age: 1,
        from: 'barracks',
        tag: 'infantry',
        radius: 7,
        bonus: { cavalry: 15 },
    },
    archer: {
        name: 'Archer',
        desc: 'Ranged unit. Strong vs infantry.',
        hp: 30,
        atk: 4,
        range: 4,
        reload: 2,
        ma: 0,
        pa: 0,
        speed: 58,
        los: 6,
        cost: { wood: 25, gold: 45 },
        time: 14,
        age: 1,
        from: 'archery_range',
        tag: 'archer',
        radius: 7,
        projectile: 'arrow',
        bonus: { spearman: 3 },
    },
    skirmisher: {
        name: 'Skirmisher',
        desc: 'Cheap ranged unit. Strong vs archers.',
        hp: 30,
        atk: 2,
        range: 4,
        reload: 3,
        ma: 0,
        pa: 3,
        speed: 58,
        los: 6,
        cost: { food: 25, wood: 35 },
        time: 12,
        age: 1,
        from: 'archery_range',
        tag: 'archer',
        radius: 7,
        projectile: 'arrow',
        bonus: { archer: 4, spearman: 3, cavalry_archer: 4, mangudai: 4 },
    },
    cavalry_archer: {
        name: 'Cavalry Archer',
        desc: 'Mounted archer. Fast hit-and-run, weak to skirmishers and spearmen.',
        hp: 50,
        atk: 6,
        range: 4,
        reload: 2,
        ma: 0,
        pa: 0,
        speed: 90,
        los: 6,
        cost: { wood: 40, gold: 70 },
        time: 24,
        age: 2,
        from: 'archery_range',
        tag: 'cavalry',
        also: 'archer',
        radius: 10,
        projectile: 'arrow',
    },
    scout: {
        name: 'Scout Cavalry',
        desc: 'Fast cavalry with wide line of sight.',
        hp: 45,
        atk: 3,
        range: 0,
        reload: 2,
        ma: 0,
        pa: 2,
        speed: 100,
        los: 8,
        cost: { food: 80 },
        time: 14,
        age: 0,
        from: 'stable',
        tag: 'cavalry',
        radius: 10,
        bonus: { monk: 6 },
    },
    knight: {
        name: 'Knight',
        desc: 'Heavy cavalry. Powerful all-rounder.',
        hp: 100,
        atk: 10,
        range: 0,
        reload: 1.8,
        ma: 2,
        pa: 2,
        speed: 88,
        los: 5,
        cost: { food: 60, gold: 75 },
        time: 18,
        age: 2,
        from: 'stable',
        tag: 'cavalry',
        radius: 10,
    },
    ram: {
        name: 'Battering Ram',
        desc: 'Siege. Devastating vs buildings, nearly immune to arrows.',
        hp: 175,
        atk: 2,
        range: 0,
        reload: 5,
        ma: -3,
        pa: 180,
        speed: 34,
        los: 3,
        cost: { wood: 160, gold: 75 },
        time: 22,
        age: 2,
        from: 'siege_workshop',
        tag: 'siege',
        radius: 12,
        bonus: { building: 125, siege: 40 },
    },
    mangonel: {
        name: 'Mangonel',
        desc: 'Siege. Hurls rocks that damage groups.',
        hp: 50,
        atk: 40,
        range: 7,
        minRange: 3,
        reload: 6,
        ma: 0,
        pa: 6,
        speed: 36,
        los: 8,
        cost: { wood: 160, gold: 135 },
        time: 24,
        age: 2,
        from: 'siege_workshop',
        tag: 'siege',
        radius: 11,
        projectile: 'stone',
        splash: 26,
        bonus: { building: 35 },
    },
    monk: {
        name: 'Monk',
        desc: 'Heals allies and converts enemy units.',
        hp: 30,
        atk: 0,
        range: 4,
        reload: 1,
        ma: 0,
        pa: 0,
        speed: 46,
        los: 11,
        cost: { gold: 100 },
        time: 18,
        age: 2,
        from: 'monastery',
        tag: 'monk',
        radius: 7,
    },
    longbow: {
        name: 'Longbowman',
        desc: 'Briton unique unit. Archer with exceptional range.',
        hp: 35,
        atk: 6,
        range: 6,
        reload: 2,
        ma: 0,
        pa: 1,
        speed: 56,
        los: 8,
        cost: { wood: 35, gold: 40 },
        time: 16,
        age: 2,
        from: 'castle',
        tag: 'archer',
        radius: 7,
        projectile: 'arrow',
    },
    throwing_axeman: {
        name: 'Throwing Axeman',
        desc: 'Frankish unique unit. Hurls axes that deal melee damage.',
        hp: 60,
        atk: 7,
        range: 3,
        reload: 2,
        ma: 0,
        pa: 1,
        speed: 58,
        los: 5,
        cost: { food: 55, gold: 25 },
        time: 16,
        age: 2,
        from: 'castle',
        tag: 'infantry',
        radius: 7,
        projectile: 'axe',
        melee: true,
        bonus: { building: 2 },
    },
    teutonic_knight: {
        name: 'Teutonic Knight',
        desc: 'Teuton unique unit. Slow, heavily armored infantry.',
        hp: 80,
        atk: 12,
        range: 0,
        reload: 2,
        ma: 5,
        pa: 2,
        speed: 42,
        los: 4,
        cost: { food: 85, gold: 40 },
        time: 17,
        age: 2,
        from: 'castle',
        tag: 'infantry',
        radius: 8,
        bonus: { building: 3 },
    },
    mangudai: {
        name: 'Mangudai',
        desc: 'Mongol unique unit. Swift cavalry archer, strong vs siege.',
        hp: 60,
        atk: 6,
        range: 4,
        reload: 2.1,
        ma: 0,
        pa: 0,
        speed: 92,
        los: 6,
        cost: { wood: 55, gold: 65 },
        time: 19,
        age: 2,
        from: 'castle',
        tag: 'cavalry',
        also: 'archer',
        radius: 10,
        projectile: 'arrow',
        bonus: { siege: 4 },
    },
    cataphract: {
        name: 'Cataphract',
        desc: 'Byzantine unique unit. Armored cavalry that cuts through infantry.',
        hp: 110,
        atk: 9,
        range: 0,
        reload: 1.8,
        ma: 2,
        pa: 1,
        speed: 84,
        los: 4,
        cost: { food: 70, gold: 75 },
        time: 20,
        age: 2,
        from: 'castle',
        tag: 'cavalry',
        radius: 10,
        bonus: { infantry: 9 },
    },
    samurai: {
        name: 'Samurai',
        desc: 'Japanese unique unit. Fast-striking swordsman, deadly vs other unique units.',
        hp: 60,
        atk: 8,
        range: 0,
        reload: 1.45,
        ma: 1,
        pa: 1,
        speed: 56,
        los: 4,
        cost: { food: 60, gold: 30 },
        time: 9,
        age: 2,
        from: 'castle',
        tag: 'infantry',
        radius: 7,
        bonus: {
            building: 2,
            longbow: 10,
            throwing_axeman: 10,
            teutonic_knight: 10,
            mangudai: 10,
            cataphract: 10,
            war_elephant: 10,
            berserk: 10,
        },
    },
    war_elephant: {
        name: 'War Elephant',
        desc: 'Persian unique unit. Slow, enormous and tramples everything around its target.',
        hp: 450,
        atk: 15,
        range: 0,
        reload: 2,
        ma: 1,
        pa: 2,
        speed: 36,
        los: 4,
        cost: { food: 170, gold: 85 },
        time: 25,
        age: 2,
        from: 'castle',
        tag: 'cavalry',
        radius: 15,
        splash: 20,
        bonus: { building: 3 },
    },
    berserk: {
        name: 'Berserk',
        desc: 'Viking unique unit. Fierce axeman who slowly heals his own wounds.',
        hp: 54,
        atk: 9,
        range: 0,
        reload: 2,
        ma: 0,
        pa: 1,
        speed: 62,
        los: 4,
        cost: { food: 65, gold: 25 },
        time: 14,
        age: 2,
        from: 'castle',
        tag: 'infantry',
        radius: 7,
        bonus: { building: 2 },
    },
    fishing_ship: {
        name: 'Fishing Ship',
        desc: 'Catches fish at sea and brings it to a Dock.',
        hp: 60,
        atk: 0,
        range: 0,
        reload: 2,
        ma: 0,
        pa: 4,
        speed: 58,
        los: 5,
        cost: { wood: 75 },
        time: 16,
        age: 0,
        from: 'dock',
        tag: 'ship',
        radius: 11,
        naval: true,
    },
    transport_ship: {
        name: 'Transport Ship',
        desc: 'Carries land units across water. Right-click it with units selected to board, then right-click the shore to land.',
        hp: 100,
        atk: 0,
        range: 0,
        reload: 2,
        ma: 0,
        pa: 6,
        speed: 74,
        los: 5,
        cost: { wood: 125 },
        time: 18,
        age: 0,
        from: 'dock',
        tag: 'ship',
        radius: 13,
        naval: true,
        cargo: 5,
    },
    galley: {
        name: 'Galley',
        desc: 'Warship firing arrows at ships and the shore.',
        hp: 120,
        atk: 6,
        range: 5,
        reload: 3,
        ma: 0,
        pa: 6,
        speed: 64,
        los: 7,
        cost: { wood: 90, gold: 30 },
        time: 22,
        age: 1,
        from: 'dock',
        tag: 'ship',
        radius: 13,
        naval: true,
        projectile: 'arrow',
        bonus: { ship: 3 },
    },
    fire_ship: {
        name: 'Fire Ship',
        desc: 'Sprays fire at close range. Destroys other ships.',
        hp: 110,
        atk: 2,
        range: 2,
        reload: 0.5,
        ma: 0,
        pa: 6,
        speed: 72,
        los: 5,
        cost: { wood: 75, gold: 45 },
        time: 20,
        age: 2,
        from: 'dock',
        tag: 'ship',
        radius: 13,
        naval: true,
        bonus: { ship: 3 },
    },
    longboat: {
        name: 'Longboat',
        desc: 'Viking warship. Fires a volley of arrows at once.',
        hp: 130,
        atk: 5,
        range: 5,
        reload: 3,
        ma: 0,
        pa: 6,
        speed: 72,
        los: 7,
        cost: { wood: 100, gold: 50 },
        time: 25,
        age: 2,
        from: 'dock',
        civ: 'vikings',
        tag: 'ship',
        radius: 13,
        naval: true,
        projectile: 'arrow',
        shots: 3,
        bonus: { ship: 2 },
    },
    trebuchet: {
        name: 'Trebuchet',
        desc: 'Huge siege engine. Unpacks to hurl boulders at buildings from extreme range, packs up to move.',
        hp: 150,
        atk: 200,
        range: 16,
        minRange: 4,
        reload: 10,
        ma: 1,
        pa: 150,
        speed: 28,
        los: 10,
        cost: { wood: 200, gold: 200 },
        time: 40,
        age: 3,
        from: 'castle',
        tag: 'siege',
        radius: 13,
        projectile: 'stone',
        splash: 20,
        bonus: { building: 100 },
    },
    trade_cart: {
        name: 'Trade Cart',
        desc: "Right-click another Market, yours or an ally's: the cart trades between the two and brings back gold. Farther markets and allies pay more.",
        hp: 70,
        atk: 0,
        range: 0,
        reload: 2,
        ma: 0,
        pa: 0,
        speed: 60,
        los: 7,
        cost: { wood: 100, gold: 50 },
        time: 25,
        age: 1,
        from: 'market',
        tag: 'trade',
        radius: 9,
        trade: true,
    },
    trade_cog: {
        name: 'Trade Cog',
        desc: "Right-click another Dock, yours or an ally's: the cog trades between the two and brings back gold.",
        hp: 80,
        atk: 0,
        range: 0,
        reload: 2,
        ma: 0,
        pa: 6,
        speed: 78,
        los: 6,
        cost: { wood: 100, gold: 50 },
        time: 30,
        age: 1,
        from: 'dock',
        tag: 'ship',
        radius: 13,
        naval: true,
        trade: true,
    },
    wolf: {
        name: 'Wolf',
        desc: 'Wild and hungry. Attacks anyone who strays too close.',
        hp: 25,
        atk: 3,
        range: 0,
        reload: 1.5,
        ma: 0,
        pa: 0,
        speed: 80,
        los: 4,
        cost: {},
        time: 0,
        age: 9,
        from: null,
        tag: 'animal',
        radius: 7,
    },
};

export interface BldDef {
    name: string;
    desc: string;
    size: number; // tiles
    hp: number;
    cost: Cost;
    time: number;
    age: number;
    los: number;
    pop?: number;
    drop?: Res[];
    atk?: number; // arrow damage
    range?: number;
    arrows?: number;
    req?: BldKind;
    ma: number;
    pa: number;
    walkable?: boolean;
    water?: boolean; // placed on water next to the shore
    wall?: boolean; // wall segment, connects to its neighbours
    gate?: boolean; // wall segment your own side can walk through
}

export const BLDS: Record<BldKind, BldDef> = {
    town_center: {
        name: 'Town Center',
        desc: 'Trains villagers, accepts all resources, advances ages.',
        size: 4,
        hp: 2400,
        cost: { wood: 275, stone: 100 },
        time: 70,
        age: 2,
        los: 8,
        pop: 5,
        drop: ['food', 'wood', 'gold', 'stone'],
        atk: 5,
        range: 6,
        arrows: 1,
        ma: 3,
        pa: 5,
    },
    house: {
        name: 'House',
        desc: 'Supports 5 population.',
        size: 2,
        hp: 550,
        cost: { wood: 25 },
        time: 10,
        age: 0,
        los: 2,
        pop: 5,
        ma: 0,
        pa: 7,
    },
    mill: {
        name: 'Mill',
        desc: 'Drop site for food. Farming technologies.',
        size: 2,
        hp: 600,
        cost: { wood: 100 },
        time: 15,
        age: 0,
        los: 4,
        drop: ['food'],
        ma: 0,
        pa: 7,
    },
    lumber_camp: {
        name: 'Lumber Camp',
        desc: 'Drop site for wood. Woodcutting technologies.',
        size: 2,
        hp: 600,
        cost: { wood: 100 },
        time: 15,
        age: 0,
        los: 4,
        drop: ['wood'],
        ma: 0,
        pa: 7,
    },
    mining_camp: {
        name: 'Mining Camp',
        desc: 'Drop site for gold and stone. Mining technologies.',
        size: 2,
        hp: 600,
        cost: { wood: 100 },
        time: 15,
        age: 0,
        los: 4,
        drop: ['gold', 'stone'],
        ma: 0,
        pa: 7,
    },
    farm: {
        name: 'Farm',
        desc: 'Renewable food source worked by one villager.',
        size: 3,
        hp: 480,
        cost: { wood: 60 },
        time: 8,
        age: 0,
        los: 1,
        ma: 0,
        pa: 0,
        walkable: true,
        req: 'mill',
    },
    palisade: {
        name: 'Palisade Wall',
        desc: 'Cheap wooden wall. Drag to build a line.',
        size: 1,
        hp: 250,
        cost: { wood: 2 },
        time: 2,
        age: 0,
        los: 1,
        ma: 2,
        pa: 5,
        wall: true,
    },
    stone_wall: {
        name: 'Stone Wall',
        desc: 'Strong stone wall. Drag to build a line.',
        size: 1,
        hp: 1200,
        cost: { stone: 5 },
        time: 4,
        age: 1,
        los: 1,
        ma: 8,
        pa: 10,
        wall: true,
    },
    palisade_gate: {
        name: 'Palisade Gate',
        desc: 'Opens for you and your allies, stays shut for enemies. Place it on a palisade wall or in a gap.',
        size: 1,
        hp: 400,
        cost: { wood: 30 },
        time: 8,
        age: 0,
        los: 2,
        ma: 2,
        pa: 5,
        wall: true,
        gate: true,
    },
    gate: {
        name: 'Gate',
        desc: 'Stone gate. Opens for you and your allies, stays shut for enemies. Place it on a wall or in a gap.',
        size: 1,
        hp: 1600,
        cost: { stone: 30 },
        time: 12,
        age: 1,
        los: 2,
        ma: 8,
        pa: 10,
        wall: true,
        gate: true,
    },
    tower: {
        name: 'Watch Tower',
        desc: 'Fires arrows at nearby enemies.',
        size: 1,
        hp: 700,
        cost: { wood: 25, stone: 125 },
        time: 25,
        age: 1,
        los: 8,
        atk: 5,
        range: 7,
        arrows: 1,
        ma: 1,
        pa: 7,
    },
    barracks: {
        name: 'Barracks',
        desc: 'Trains infantry.',
        size: 3,
        hp: 1200,
        cost: { wood: 175 },
        time: 25,
        age: 0,
        los: 5,
        ma: 0,
        pa: 7,
    },
    archery_range: {
        name: 'Archery Range',
        desc: 'Trains archers and skirmishers.',
        size: 3,
        hp: 1200,
        cost: { wood: 175 },
        time: 25,
        age: 1,
        los: 5,
        req: 'barracks',
        ma: 0,
        pa: 7,
    },
    stable: {
        name: 'Stable',
        desc: 'Trains cavalry.',
        size: 3,
        hp: 1200,
        cost: { wood: 175 },
        time: 25,
        age: 1,
        los: 5,
        req: 'barracks',
        ma: 0,
        pa: 7,
    },
    blacksmith: {
        name: 'Blacksmith',
        desc: 'Researches attack and armor upgrades.',
        size: 3,
        hp: 1200,
        cost: { wood: 150 },
        time: 25,
        age: 1,
        req: 'barracks',
        los: 5,
        ma: 0,
        pa: 7,
    },
    siege_workshop: {
        name: 'Siege Workshop',
        desc: 'Builds rams and mangonels.',
        size: 3,
        hp: 1500,
        cost: { wood: 200 },
        time: 30,
        age: 2,
        los: 5,
        req: 'blacksmith',
        ma: 0,
        pa: 7,
    },
    monastery: {
        name: 'Monastery',
        desc: 'Trains monks.',
        size: 3,
        hp: 1500,
        cost: { wood: 175 },
        time: 30,
        age: 2,
        req: 'market',
        los: 5,
        ma: 0,
        pa: 7,
    },
    castle: {
        name: 'Castle',
        desc: 'Mighty fortress. Fires many arrows, trains your unique unit and Trebuchets.',
        size: 4,
        hp: 4800,
        cost: { stone: 650 },
        time: 90,
        age: 2,
        los: 10,
        pop: 20,
        atk: 7,
        range: 8,
        arrows: 4,
        ma: 8,
        pa: 11,
    },
    market: {
        name: 'Market',
        desc: 'Buy and sell food, wood and stone for gold.',
        size: 3,
        hp: 1500,
        cost: { wood: 175 },
        time: 30,
        age: 1,
        req: 'mill',
        los: 5,
        ma: 0,
        pa: 7,
    },
    dock: {
        name: 'Dock',
        desc: 'Built on the shore. Builds ships and takes fish from Fishing Ships.',
        size: 3,
        hp: 1800,
        cost: { wood: 150 },
        time: 30,
        age: 0,
        los: 6,
        drop: ['food'],
        ma: 0,
        pa: 7,
        water: true,
    },
    university: {
        name: 'University',
        desc: 'Researches Ballistics, Murder Holes, Masonry, Chemistry and the Treadmill Crane.',
        size: 3,
        hp: 2100,
        cost: { wood: 200 },
        time: 40,
        age: 2,
        req: 'blacksmith',
        los: 5,
        ma: 0,
        pa: 7,
    },
    wonder: {
        name: 'Wonder',
        desc: 'Stand it for 3 minutes to win the game.',
        size: 5,
        hp: 4800,
        cost: { food: 800, wood: 800, gold: 800, stone: 800 },
        time: 150,
        age: 3,
        los: 8,
        ma: 8,
        pa: 11,
    },
};

export interface Player {
    id: number;
    civ: string;
    team: number; // 0 = no team
    active: boolean;
    human: boolean;
    diff: number;
    popLimit: number;
    gatherKind: Record<string, number>;
    price: Record<Res, number>;
    res: Record<Res, number>;
    age: number;
    techs: Set<string>;
    mods: Partial<Record<UnitKind, Mod>>;
    gather: Record<Res, number>;
    carry: number;
    cargo: number; // extra transport capacity
    vilSpeed: number;
    farmFood: number;
    trainSpeed: number;
    trainAt: Partial<Record<BldKind, number>>; // extra training speed per building
    buildSpeed: number;
    heal: number; // monk healing speed
    faith: number; // conversion resistance
    bldAtk: number;
    bldArrows: number;
    bldRange: number;
    bldHp: number;
    costMod: Partial<Record<UnitKind, Cost>>; // added to a unit's cost (negative = cheaper)
    tradeFee: number; // market: share lost when selling
    tributeFee: number; // share lost when sending resources to an ally
    defeated: boolean;
    color: string;
    dark: string;
    light: string;
    name: string;
    stats: { trained: number; killed: number; lost: number; razed: number; gathered: number; ages: number[] };
}

export interface Mod {
    hp: number;
    atk: number;
    ma: number;
    pa: number;
    range: number;
    speed: number;
    los: number;
    name?: string;
    bonus: number;
}

export function mod(p: Player, k: UnitKind): Mod {
    return (p.mods[k] ??= { hp: 0, atk: 0, ma: 0, pa: 0, range: 0, speed: 0, los: 0, bonus: 0 });
}

const has = (d: UnitDef, tags: Tag[]) => tags.includes(d.tag) || (!!d.also && tags.includes(d.also));
function eachTag(p: Player, tags: Tag[], fn: (m: Mod) => void) {
    for (const k of Object.keys(UNITS) as UnitKind[]) if (has(UNITS[k], tags)) fn(mod(p, k));
}
// Melee infantry and cavalry (blacksmith attack): bows don't get sharper swords.
function eachMelee(p: Player, fn: (m: Mod) => void) {
    for (const k of Object.keys(UNITS) as UnitKind[]) {
        const d = UNITS[k];
        if (has(d, ['infantry', 'cavalry']) && (!d.projectile || d.melee)) fn(mod(p, k));
    }
}
const upgrade = (k: UnitKind, name: string, o: Partial<Mod>) => (p: Player) => {
    const m = mod(p, k);
    for (const [key, v] of Object.entries(o)) (m as unknown as Record<string, number>)[key] += v as number;
    m.name = name;
};

export interface TechDef {
    name: string;
    desc: string;
    at: BldKind;
    cost: Cost;
    time: number;
    age: number;
    req?: string;
    ageUp?: number;
    hp?: { kinds?: UnitKind[]; tags?: Tag[]; v: number };
    apply: (p: Player) => void;
}

const fx = (fn: (p: Player) => void) => fn;

// What a unit costs this player, after technologies such as Supplies.
// Villagers that can work one farm at the same time.
export const FARM_CREW = 2;

export function unitCost(p: Player, k: UnitKind): Cost {
    const d = p.costMod[k];
    if (!d) return UNITS[k].cost;
    const c: Cost = { ...UNITS[k].cost };
    for (const r of RES) if (d[r]) c[r] = Math.max(0, (c[r] ?? 0) + d[r]!);
    return c;
}

export const TECHS: Record<string, TechDef> = {
    feudal: {
        name: 'Feudal Age',
        desc: 'Advance to the Feudal Age. Unlocks new buildings, units and technologies.',
        at: 'town_center',
        cost: { food: 500 },
        time: 40,
        age: 0,
        ageUp: 1,
        apply: fx(() => {}),
    },
    castle: {
        name: 'Castle Age',
        desc: 'Advance to the Castle Age.',
        at: 'town_center',
        cost: { food: 800, gold: 200 },
        time: 55,
        age: 1,
        ageUp: 2,
        apply: fx(() => {}),
    },
    imperial: {
        name: 'Imperial Age',
        desc: 'Advance to the Imperial Age.',
        at: 'town_center',
        cost: { food: 1000, gold: 800 },
        time: 70,
        age: 2,
        ageUp: 3,
        apply: fx(() => {}),
    },
    loom: {
        name: 'Loom',
        desc: 'Villagers +15 HP, +1/+2 armor.',
        at: 'town_center',
        cost: { gold: 50 },
        time: 12,
        age: 0,
        hp: { kinds: ['villager'], v: 15 },
        apply: fx((p) => {
            const m = mod(p, 'villager');
            m.hp += 15;
            m.ma += 1;
            m.pa += 2;
        }),
    },
    wheelbarrow: {
        name: 'Wheelbarrow',
        desc: 'Villagers carry +5 and move 10% faster.',
        at: 'town_center',
        cost: { food: 175, wood: 50 },
        time: 25,
        age: 1,
        apply: fx((p) => {
            p.carry += 5;
            p.vilSpeed += 0.1;
        }),
    },
    hand_cart: {
        name: 'Hand Cart',
        desc: 'Villagers carry +5 and move 10% faster.',
        at: 'town_center',
        cost: { food: 300, wood: 200 },
        time: 35,
        age: 2,
        req: 'wheelbarrow',
        apply: fx((p) => {
            p.carry += 5;
            p.vilSpeed += 0.1;
        }),
    },
    town_watch: {
        name: 'Town Watch',
        desc: 'Buildings +4 line of sight and Town Centers fire +1 arrow.',
        at: 'town_center',
        cost: { food: 75 },
        time: 15,
        age: 1,
        apply: fx((p) => {
            p.bldArrows += 1;
        }),
    },
    horse_collar: {
        name: 'Horse Collar',
        desc: 'Farms hold +75 food.',
        at: 'mill',
        cost: { food: 75, wood: 75 },
        time: 20,
        age: 1,
        apply: fx((p) => {
            p.farmFood += 75;
        }),
    },
    heavy_plow: {
        name: 'Heavy Plow',
        desc: 'Farms hold +125 food; farmers work 15% faster.',
        at: 'mill',
        cost: { food: 125, wood: 125 },
        time: 30,
        age: 2,
        req: 'horse_collar',
        apply: fx((p) => {
            p.farmFood += 125;
            p.gather.food += 0.15;
        }),
    },
    double_bit_axe: {
        name: 'Double-Bit Axe',
        desc: 'Lumberjacks work 20% faster.',
        at: 'lumber_camp',
        cost: { food: 100, wood: 50 },
        time: 18,
        age: 1,
        apply: fx((p) => {
            p.gather.wood += 0.2;
        }),
    },
    bow_saw: {
        name: 'Bow Saw',
        desc: 'Lumberjacks work 20% faster.',
        at: 'lumber_camp',
        cost: { food: 150, wood: 100 },
        time: 30,
        age: 2,
        req: 'double_bit_axe',
        apply: fx((p) => {
            p.gather.wood += 0.2;
        }),
    },
    gold_mining: {
        name: 'Gold Mining',
        desc: 'Gold miners work 15% faster.',
        at: 'mining_camp',
        cost: { food: 100, wood: 75 },
        time: 20,
        age: 1,
        apply: fx((p) => {
            p.gather.gold += 0.15;
        }),
    },
    stone_mining: {
        name: 'Stone Mining',
        desc: 'Stone miners work 15% faster.',
        at: 'mining_camp',
        cost: { food: 100, wood: 75 },
        time: 20,
        age: 1,
        apply: fx((p) => {
            p.gather.stone += 0.15;
        }),
    },
    forging: {
        name: 'Forging',
        desc: 'Infantry and cavalry +1 attack.',
        at: 'blacksmith',
        cost: { food: 150 },
        time: 22,
        age: 1,
        apply: fx((p) =>
            eachMelee(p, (m) => {
                m.atk += 1;
            }),
        ),
    },
    iron_casting: {
        name: 'Iron Casting',
        desc: 'Infantry and cavalry +1 attack.',
        at: 'blacksmith',
        cost: { food: 220, gold: 120 },
        time: 30,
        age: 2,
        req: 'forging',
        apply: fx((p) =>
            eachMelee(p, (m) => {
                m.atk += 1;
            }),
        ),
    },
    fletching: {
        name: 'Fletching',
        desc: 'Archers, towers and town centers +1 attack and +1 range.',
        at: 'blacksmith',
        cost: { food: 100, gold: 50 },
        time: 22,
        age: 1,
        apply: fx((p) => {
            eachTag(p, ['archer'], (m) => {
                m.atk += 1;
                m.range += 1;
            });
            p.bldRange += 1;
        }),
    },
    bodkin_arrow: {
        name: 'Bodkin Arrow',
        desc: 'Archers, towers and town centers +1 attack and +1 range.',
        at: 'blacksmith',
        cost: { food: 200, gold: 100 },
        time: 30,
        age: 2,
        req: 'fletching',
        apply: fx((p) => {
            eachTag(p, ['archer'], (m) => {
                m.atk += 1;
                m.range += 1;
            });
            p.bldRange += 1;
        }),
    },
    scale_mail: {
        name: 'Scale Mail Armor',
        desc: 'Infantry +1/+1 armor.',
        at: 'blacksmith',
        cost: { food: 100 },
        time: 20,
        age: 1,
        apply: fx((p) =>
            eachTag(p, ['infantry'], (m) => {
                m.ma += 1;
                m.pa += 1;
            }),
        ),
    },
    scale_barding: {
        name: 'Scale Barding Armor',
        desc: 'Cavalry +1/+1 armor.',
        at: 'blacksmith',
        cost: { food: 150 },
        time: 22,
        age: 1,
        apply: fx((p) =>
            eachTag(p, ['cavalry'], (m) => {
                m.ma += 1;
                m.pa += 1;
            }),
        ),
    },
    padded_armor: {
        name: 'Padded Archer Armor',
        desc: 'Archers +1/+1 armor.',
        at: 'blacksmith',
        cost: { food: 100 },
        time: 20,
        age: 1,
        apply: fx((p) =>
            eachTag(p, ['archer'], (m) => {
                m.ma += 1;
                m.pa += 1;
            }),
        ),
    },
    man_at_arms: {
        name: 'Man-at-Arms',
        desc: 'Upgrade Militia: +10 HP, +2 attack.',
        at: 'barracks',
        cost: { food: 100, gold: 40 },
        time: 20,
        age: 1,
        hp: { kinds: ['militia'], v: 10 },
        apply: fx((p) => {
            const m = mod(p, 'militia');
            m.hp += 10;
            m.atk += 2;
            m.name = 'Man-at-Arms';
        }),
    },
    long_swordsman: {
        name: 'Long Swordsman',
        desc: 'Upgrade Man-at-Arms: +10 HP, +3 attack.',
        at: 'barracks',
        cost: { food: 200, gold: 65 },
        time: 30,
        age: 2,
        req: 'man_at_arms',
        hp: { kinds: ['militia'], v: 10 },
        apply: fx((p) => {
            const m = mod(p, 'militia');
            m.hp += 10;
            m.atk += 3;
            m.name = 'Long Swordsman';
        }),
    },
    two_handed: {
        name: 'Two-Handed Swordsman',
        desc: 'Upgrade Long Swordsman: +5 HP, +3 attack.',
        at: 'barracks',
        cost: { food: 300, gold: 100 },
        time: 40,
        age: 3,
        req: 'long_swordsman',
        hp: { kinds: ['militia'], v: 5 },
        apply: upgrade('militia', 'Two-Handed Swordsman', { hp: 5, atk: 3 }),
    },
    champion: {
        name: 'Champion',
        desc: 'Upgrade Two-Handed Swordsman: +10 HP, +1 attack, +1 armor.',
        at: 'barracks',
        cost: { food: 750, gold: 350 },
        time: 45,
        age: 3,
        req: 'two_handed',
        hp: { kinds: ['militia'], v: 10 },
        apply: upgrade('militia', 'Champion', { hp: 10, atk: 1, ma: 1 }),
    },
    pikeman: {
        name: 'Pikeman',
        desc: 'Upgrade Spearman: +10 HP, +10 bonus vs cavalry.',
        at: 'barracks',
        cost: { food: 160, gold: 90 },
        time: 30,
        age: 2,
        hp: { kinds: ['spearman'], v: 10 },
        apply: upgrade('spearman', 'Pikeman', { hp: 10, bonus: 10 }),
    },
    halberdier: {
        name: 'Halberdier',
        desc: 'Upgrade Pikeman: +15 HP, +1 attack, +12 bonus vs cavalry.',
        at: 'barracks',
        cost: { food: 300, gold: 600 },
        time: 40,
        age: 3,
        req: 'pikeman',
        hp: { kinds: ['spearman'], v: 15 },
        apply: upgrade('spearman', 'Halberdier', { hp: 15, atk: 1, bonus: 12 }),
    },
    elite_skirmisher: {
        name: 'Elite Skirmisher',
        desc: 'Upgrade Skirmisher: +5 HP, +1 attack, +1 range, +1 pierce armor.',
        at: 'archery_range',
        cost: { wood: 230, gold: 130 },
        time: 35,
        age: 2,
        hp: { kinds: ['skirmisher'], v: 5 },
        apply: upgrade('skirmisher', 'Elite Skirmisher', { hp: 5, atk: 1, range: 1, pa: 1 }),
    },
    heavy_cav_archer: {
        name: 'Heavy Cavalry Archer',
        desc: 'Upgrade Cavalry Archer: +10 HP, +1 attack, +1 range.',
        at: 'archery_range',
        cost: { food: 900, gold: 500 },
        time: 50,
        age: 3,
        hp: { kinds: ['cavalry_archer'], v: 10 },
        apply: upgrade('cavalry_archer', 'Heavy Cavalry Archer', { hp: 10, atk: 1, range: 1 }),
    },
    crossbowman: {
        name: 'Crossbowman',
        desc: 'Upgrade Archer: +5 HP, +1 attack, +1 range.',
        at: 'archery_range',
        cost: { food: 125, gold: 75 },
        time: 30,
        age: 2,
        hp: { kinds: ['archer'], v: 5 },
        apply: fx((p) => {
            const m = mod(p, 'archer');
            m.hp += 5;
            m.atk += 1;
            m.range += 1;
            m.name = 'Crossbowman';
        }),
    },
    arbalest: {
        name: 'Arbalest',
        desc: 'Upgrade Crossbowman: +5 HP, +1 attack.',
        at: 'archery_range',
        cost: { food: 350, gold: 300 },
        time: 40,
        age: 3,
        req: 'crossbowman',
        hp: { kinds: ['archer'], v: 5 },
        apply: fx((p) => {
            const m = mod(p, 'archer');
            m.hp += 5;
            m.atk += 1;
            m.name = 'Arbalest';
        }),
    },
    light_cavalry: {
        name: 'Light Cavalry',
        desc: 'Upgrade Scout: +15 HP, +4 attack.',
        at: 'stable',
        cost: { food: 150, gold: 50 },
        time: 30,
        age: 2,
        hp: { kinds: ['scout'], v: 15 },
        apply: fx((p) => {
            const m = mod(p, 'scout');
            m.hp += 15;
            m.atk += 4;
            m.name = 'Light Cavalry';
        }),
    },
    hussar: {
        name: 'Hussar',
        desc: 'Upgrade Light Cavalry: +15 HP, +2 attack, +1 melee armor.',
        at: 'stable',
        cost: { food: 500, gold: 600 },
        time: 50,
        age: 3,
        req: 'light_cavalry',
        hp: { kinds: ['scout'], v: 15 },
        apply: upgrade('scout', 'Hussar', { hp: 15, atk: 2, ma: 1 }),
    },
    cavalier: {
        name: 'Cavalier',
        desc: 'Upgrade Knight: +20 HP, +2 attack.',
        at: 'stable',
        cost: { food: 300, gold: 300 },
        time: 40,
        age: 3,
        hp: { kinds: ['knight'], v: 20 },
        apply: fx((p) => {
            const m = mod(p, 'knight');
            m.hp += 20;
            m.atk += 2;
            m.name = 'Cavalier';
        }),
    },
    masonry: {
        name: 'Masonry',
        desc: 'Buildings +10% HP.',
        at: 'university',
        cost: { wood: 175, stone: 150 },
        time: 30,
        age: 2,
        apply: fx((p) => {
            p.bldHp += 0.1;
        }),
    },
    architecture: {
        name: 'Architecture',
        desc: 'Buildings +10% HP.',
        at: 'university',
        cost: { wood: 300, stone: 200 },
        time: 40,
        age: 3,
        req: 'masonry',
        apply: fx((p) => {
            p.bldHp += 0.1;
        }),
    },
    ballistics: {
        name: 'Ballistics',
        desc: 'Archers, ships, towers and castles aim where moving targets will be, so fast units no longer dodge.',
        at: 'university',
        cost: { wood: 300, gold: 175 },
        time: 40,
        age: 2,
        apply: fx(() => {}),
    },
    murder_holes: {
        name: 'Murder Holes',
        desc: 'Towers, Town Centers and Castles can shoot enemies right at their walls.',
        at: 'university',
        cost: { food: 200, stone: 100 },
        time: 30,
        age: 2,
        apply: fx(() => {}),
    },
    treadmill_crane: {
        name: 'Treadmill Crane',
        desc: 'Villagers build 20% faster.',
        at: 'university',
        cost: { wood: 200, stone: 300 },
        time: 30,
        age: 2,
        apply: fx((p) => {
            p.buildSpeed += 0.2;
        }),
    },
    chemistry: {
        name: 'Chemistry',
        desc: 'Archers, ships, towers and castles +1 attack.',
        at: 'university',
        cost: { food: 300, gold: 200 },
        time: 40,
        age: 3,
        apply: fx((p) => {
            eachTag(p, ['archer'], (m) => {
                m.atk += 1;
            });
            for (const k of ['galley', 'longboat'] as UnitKind[]) mod(p, k).atk += 1;
            p.bldAtk += 1;
        }),
    },
    gillnets: {
        name: 'Gillnets',
        desc: 'Fishermen and Fishing Ships work 25% faster.',
        at: 'dock',
        cost: { food: 150, wood: 200 },
        time: 30,
        age: 1,
        apply: fx((p) => {
            for (const k of ['fish', 'deep_fish']) p.gatherKind[k] = (p.gatherKind[k] ?? 1) * 1.25;
        }),
    },
    careening: {
        name: 'Careening',
        desc: 'Ships +1 pierce armor. Transport Ships carry +5 units.',
        at: 'dock',
        cost: { food: 250, gold: 150 },
        time: 30,
        age: 2,
        apply: fx((p) => {
            eachTag(p, ['ship'], (m) => {
                m.pa += 1;
            });
            p.cargo += 5;
        }),
    },
    war_galley: {
        name: 'War Galley',
        desc: 'Upgrade Galley: +30 HP, +1 attack, +1 range.',
        at: 'dock',
        cost: { food: 230, gold: 100 },
        time: 35,
        age: 2,
        hp: { kinds: ['galley'], v: 30 },
        apply: fx((p) => {
            const m = mod(p, 'galley');
            m.hp += 30;
            m.atk += 1;
            m.range += 1;
            m.name = 'War Galley';
        }),
    },
    supplies: {
        name: 'Supplies',
        desc: 'Militia line costs 15 less food.',
        at: 'barracks',
        cost: { food: 150, gold: 100 },
        time: 25,
        age: 1,
        apply: fx((p) => {
            (p.costMod.militia ??= {}).food = -15;
        }),
    },
    town_patrol: {
        name: 'Town Patrol',
        desc: 'Town Centers fire +1 arrow and buildings see farther.',
        at: 'town_center',
        cost: { food: 300, gold: 100 },
        time: 30,
        age: 2,
        req: 'town_watch',
        apply: fx((p) => {
            p.bldArrows += 1;
        }),
    },
    caravan: {
        name: 'Caravan',
        desc: 'Trade Carts and Trade Cogs move 50% faster.',
        at: 'market',
        cost: { food: 200, gold: 200 },
        time: 30,
        age: 2,
        apply: fx((p) => {
            for (const k of ['trade_cart', 'trade_cog'] as UnitKind[]) mod(p, k).speed += UNITS[k].speed * 0.5;
        }),
    },
    guilds: {
        name: 'Guilds',
        desc: 'Market fee drops from 30% to 15% when selling.',
        at: 'market',
        cost: { food: 300, gold: 200 },
        time: 30,
        age: 2,
        apply: fx((p) => {
            p.tradeFee = 0.15;
        }),
    },
    coinage: {
        name: 'Coinage',
        desc: 'Tribute fee drops from 30% to 20%.',
        at: 'market',
        cost: { food: 200, gold: 100 },
        time: 25,
        age: 1,
        apply: fx((p) => {
            p.tributeFee = Math.min(p.tributeFee, 0.2);
        }),
    },
    banking: {
        name: 'Banking',
        desc: 'Tribute to allies is free.',
        at: 'market',
        cost: { food: 200, gold: 300 },
        time: 30,
        age: 2,
        req: 'coinage',
        apply: fx((p) => {
            p.tributeFee = 0;
        }),
    },
    conscription: {
        name: 'Conscription',
        desc: 'Military units train 33% faster.',
        at: 'castle',
        cost: { food: 400, gold: 200 },
        time: 40,
        age: 3,
        apply: fx((p) => {
            p.trainSpeed += 0.33;
        }),
    },
};

export const TRAINS: Partial<Record<BldKind, UnitKind[]>> = {};
for (const k of Object.keys(UNITS) as UnitKind[])
    if (UNITS[k].from && UNITS[k].from !== 'castle' && !UNITS[k].civ) (TRAINS[UNITS[k].from!] ??= []).push(k);

export function unitName(p: Player, k: UnitKind) {
    return p.mods[k]?.name ?? UNITS[k].name;
}

export function costText(c: Cost) {
    return RES.filter((r) => c[r])
        .map((r) => `${c[r]} ${r}`)
        .join(', ');
}

// A civ's own bonuses, plus a team bonus every ally (itself included) receives.
export interface CivDef {
    name: string;
    uu: UnitKind;
    bonus: string[];
    apply: (p: Player) => void;
    team: string;
    teamApply: (p: Player) => void;
}

const hpPct = (p: Player, tags: Tag[], f: number) => {
    for (const k of Object.keys(UNITS) as UnitKind[])
        if (has(UNITS[k], tags)) mod(p, k).hp += Math.round(UNITS[k].hp * f);
};

export const CIVS: Record<string, CivDef> = {
    britons: {
        name: 'Britons',
        uu: 'longbow',
        bonus: ['Archers +1 range', 'Shepherds work 25% faster', 'Archery Ranges work 20% faster'],
        apply: (p) => {
            eachTag(p, ['archer'], (m) => {
                m.range += 1;
            });
            p.gatherKind.sheep = 1.25;
            p.trainAt.archery_range = (p.trainAt.archery_range ?? 0) + 0.2;
        },
        team: 'Archery Ranges train 20% faster',
        teamApply: (p) => {
            p.trainAt.archery_range = (p.trainAt.archery_range ?? 0) + 0.2;
        },
    },
    byzantines: {
        name: 'Byzantines',
        uu: 'cataphract',
        bonus: ['Buildings +10% HP', 'Spearmen and Skirmishers +1 pierce armor'],
        apply: (p) => {
            p.bldHp += 0.1;
            for (const k of ['spearman', 'skirmisher'] as UnitKind[]) mod(p, k).pa += 1;
        },
        team: 'Monks heal 50% faster',
        teamApply: (p) => {
            p.heal += 0.5;
        },
    },
    franks: {
        name: 'Franks',
        uu: 'throwing_axeman',
        bonus: ['Cavalry +20% HP', 'Foragers work 25% faster'],
        apply: (p) => {
            for (const k of ['scout', 'knight'] as UnitKind[]) mod(p, k).hp += Math.round(UNITS[k].hp * 0.2);
            p.gatherKind.berry = 1.25;
        },
        team: 'Knights +2 line of sight',
        teamApply: (p) => {
            mod(p, 'knight').los += 2;
        },
    },
    japanese: {
        name: 'Japanese',
        uu: 'samurai',
        bonus: ['Fishermen and Fishing Ships work 25% faster', 'Infantry +1 attack'],
        apply: (p) => {
            p.gatherKind.fish = 1.25;
            p.gatherKind.deep_fish = 1.25;
            eachTag(p, ['infantry'], (m) => {
                m.atk += 1;
            });
        },
        team: 'Galleys +50% line of sight',
        teamApply: (p) => {
            mod(p, 'galley').los += 3;
            mod(p, 'longboat').los += 3;
        },
    },
    mongols: {
        name: 'Mongols',
        uu: 'mangudai',
        bonus: ['Hunters work 40% faster', 'Scout Cavalry +30% HP', 'Cavalry +10% speed'],
        apply: (p) => {
            p.gatherKind.deer = p.gatherKind.boar = 1.4;
            mod(p, 'scout').hp += 14;
            for (const k of Object.keys(UNITS) as UnitKind[])
                if (UNITS[k].tag === 'cavalry') mod(p, k).speed += UNITS[k].speed * 0.1;
        },
        team: 'Scout Cavalry +2 line of sight',
        teamApply: (p) => {
            mod(p, 'scout').los += 2;
        },
    },
    persians: {
        name: 'Persians',
        uu: 'war_elephant',
        bonus: ['Start with +50 food and wood', 'Town Centers train villagers 15% faster'],
        apply: (p) => {
            p.res.food += 50;
            p.res.wood += 50;
            p.trainAt.town_center = (p.trainAt.town_center ?? 0) + 0.15;
        },
        team: 'Knights +1 attack',
        teamApply: (p) => {
            mod(p, 'knight').atk += 1;
        },
    },
    teutons: {
        name: 'Teutons',
        uu: 'teutonic_knight',
        bonus: ['Buildings +15% HP', 'Infantry +1 melee armor'],
        apply: (p) => {
            p.bldHp += 0.15;
            eachTag(p, ['infantry'], (m) => {
                m.ma += 1;
            });
        },
        team: 'Units resist conversion 50% longer',
        teamApply: (p) => {
            p.faith += 0.5;
        },
    },
    vikings: {
        name: 'Vikings',
        uu: 'berserk',
        bonus: ['Infantry +15% HP', 'Villagers carry +3', 'Builds Longboats at the Dock'],
        apply: (p) => {
            hpPct(p, ['infantry'], 0.15);
            p.carry += 3;
        },
        team: 'Transport Ships carry +5 units',
        teamApply: (p) => {
            p.cargo += 5;
        },
    },
};

// Units a building can train for a given player (castles train the civ's unique unit; some civs have their own extras).
export function trainsAt(p: Player, b: BldKind): UnitKind[] {
    if (b === 'castle') return [CIVS[p.civ].uu, 'trebuchet'];
    return [
        ...(TRAINS[b] ?? []),
        ...(Object.keys(UNITS) as UnitKind[]).filter((k) => UNITS[k].civ === p.civ && UNITS[k].from === b),
    ];
}

export const COLORS = [
    { color: '#2f6fd6', name: 'Blue' },
    { color: '#d23c32', name: 'Red' },
    { color: '#3fa34d', name: 'Green' },
    { color: '#e3b92a', name: 'Yellow' },
    { color: '#25b4c2', name: 'Cyan' },
    { color: '#8e4fc9', name: 'Purple' },
    { color: '#8a9099', name: 'Grey' },
    { color: '#e5782e', name: 'Orange' },
];
