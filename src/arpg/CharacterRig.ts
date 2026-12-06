import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  buildRecoloredKayKitTexture,
  KAYKIT_PALETTES,
} from './PaletteRecolor';
import type { CharacterModelId, WeaponAssetId } from './types';

export type AnimKey =
  | 'idle'
  | 'run'
  | 'melee_slash'
  | 'melee_chop'
  | 'melee_spin'
  | 'bow_draw'
  | 'bow_shoot'
  | 'magic_shoot'
  | 'magic_cast'
  | 'dodge'
  | 'hit'
  | 'death'
  | 'awaken'
  | 'taunt';

const CLIP_CANDIDATES: Record<AnimKey, string[]> = {
  idle: ['Idle_A', 'Skeletons_Idle', 'Idle_B'],
  run: ['Running_A', 'Running_B', 'Walking_A'],
  melee_slash: ['Melee_1H_Attack_Slice_Horizontal', 'Melee_1H_Attack_Slice_Diagonal', 'Melee_1H_Attack_Chop'],
  melee_chop: ['Melee_2H_Attack_Chop', 'Melee_1H_Attack_Jump_Chop', 'Melee_1H_Attack_Chop'],
  melee_spin: ['Melee_2H_Attack_Spinning', 'Melee_2H_Attack_Spin', 'Melee_2H_Attack_Slice'],
  bow_draw: ['Ranged_Bow_Draw', 'Ranged_2H_Aiming'],
  bow_shoot: ['Ranged_Bow_Release', 'Ranged_2H_Shoot', 'Ranged_1H_Shoot'],
  magic_shoot: ['Ranged_Magic_Shoot', 'Ranged_1H_Shoot'],
  magic_cast: ['Ranged_Magic_Spellcasting', 'Ranged_Magic_Raise', 'Ranged_Magic_Summon'],
  dodge: ['Dodge_Forward', 'Jump_Full_Short'],
  hit: ['Hit_A', 'Hit_B'],
  death: ['Death_A', 'Death_B', 'Skeletons_Death'],
  awaken: ['Skeletons_Awaken_Floor', 'Spawn_Ground', 'Idle_A'],
  taunt: ['Skeletons_Taunt', 'Cheering', 'Idle_B'],
};

interface SocketTransform {
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: number;
}

const WEAPON_SOCKET_FIX: Partial<Record<WeaponAssetId, SocketTransform>> = {
  'bits/bow_B_withString': { rot: [0, Math.PI / 2, 0], scale: 0.92 },
  'bits/sword_E': { pos: [0, 0.08, 0], scale: 1.08 },
  'bits/sword_B': { pos: [0, 0.05, 0], scale: 1.0 },
  'bits/axe_C': { pos: [0, 0.08, 0], scale: 1.05 },
  'bits/hammer_B': { pos: [0, 0.08, 0], scale: 1.05 },
  'bits/halberd': { pos: [0, 0.14, 0], scale: 1.08 },
  'bits/staff_B': { pos: [0, 0.1, 0], scale: 1.05 },
  'bits/shield_C': { rot: [0, Math.PI / 2, 0], scale: 1.0 },
  'adv/bow_withString': { rot: [0, 0, 0], scale: 1.0 },
  'adv/spellbook_open': { pos: [0, 0.06, 0.05], rot: [0.35, 0, 0], scale: 0.92 },
};

export interface SpawnedActor {
  /** Outer wrapper: safe for world position, Y rotation, and uniform boss/elite scale! */
  root: THREE.Group;
  modelRoot: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  handRight: THREE.Object3D | null;
  handLeft: THREE.Object3D | null;
  bodyMeshes: THREE.Mesh[];
  baseMaterial: THREE.Material;
  currentAnim: AnimKey | null;
  currentAction: THREE.AnimationAction | null;
  flashTimer: number;
  baseScale: number;
  setWeapons(right?: WeaponAssetId, left?: WeaponAssetId): void;
  play(key: AnimKey, opts?: { loop?: boolean; fade?: number; speed?: number; force?: boolean }): void;
  triggerHitFlash(duration?: number): void;
  update(dt: number, throttleSkip?: boolean): void;
}

export class ArpgAssetBank {
  private readonly loader = new GLTFLoader();
  private readonly charTemplates = new Map<CharacterModelId, THREE.Group>();
  private readonly weaponTemplates = new Map<WeaponAssetId, THREE.Group>();
  private readonly rawClips = new Map<string, THREE.AnimationClip>();
  private readonly resolvedClips = new Map<AnimKey, THREE.AnimationClip>();
  private readonly paletteMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly glowMaterials = new Map<number, THREE.MeshBasicMaterial>();
  private readonly hitFlashMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private loaded = false;
  private loadingPromise: Promise<void> | null = null;

  public async preloadCore(): Promise<void> {
    if (this.loaded) return;
    if (this.loadingPromise) return this.loadingPromise;
    this.loadingPromise = this.doPreload();
    await this.loadingPromise;
    this.loaded = true;
  }

  private async doPreload(): Promise<void> {
    const charIds: CharacterModelId[] = [
      'Skeleton_Warrior',
      'Skeleton_Mage',
      'Skeleton_Rogue',
      'Skeleton_Minion',
      'Knight',
      'Ranger',
      'Mage',
      'Rogue',
      'Rogue_Hooded',
      'Barbarian',
    ];

    const animPacks = [
      'Rig_Medium_MovementBasic',
      'Rig_Medium_MovementAdvanced',
      'Rig_Medium_CombatMelee',
      'Rig_Medium_CombatRanged',
      'Rig_Medium_General',
      'Rig_Medium_Special',
    ];

    const weaponIds: WeaponAssetId[] = [
      'adv/sword_1handed',
      'adv/sword_2handed',
      'adv/axe_1handed',
      'adv/axe_2handed',
      'adv/dagger',
      'adv/bow_withString',
      'adv/crossbow_2handed',
      'adv/staff',
      'adv/wand',
      'adv/spellbook_open',
      'adv/shield_badge',
      'adv/shield_round',
      'adv/shield_spikes',
      'skel/Skeleton_Blade',
      'skel/Skeleton_Axe',
      'skel/Skeleton_Crossbow',
      'skel/Skeleton_Staff',
      'skel/Skeleton_Shield_Large_A',
      'skel/Skeleton_Shield_Small_A',
      'bits/sword_B',
      'bits/sword_E',
      'bits/axe_C',
      'bits/hammer_B',
      'bits/halberd',
      'bits/spear_A',
      'bits/staff_B',
      'bits/bow_B_withString',
      'bits/shield_C',
    ];

    // Load characters + animations + weapons in parallel batches
    await Promise.all([
      ...charIds.map(async (id) => {
        const gltf = await this.loader.loadAsync(`/assets/arpg/characters/${id}.glb`);
        this.normalizeCharacterTemplate(gltf.scene);
        this.charTemplates.set(id, gltf.scene);
      }),
      ...animPacks.map(async (pack) => {
        const gltf = await this.loader.loadAsync(`/assets/arpg/animations/${pack}.glb`);
        for (const clip of gltf.animations) {
          // Strip .scale tracks to cut CPU mixer load ~40% and prevent overriding wrapper/boss scales!
          const pruned = new THREE.AnimationClip(
            clip.name,
            clip.duration,
            clip.tracks.filter((tr) => !tr.name.endsWith('.scale')),
          );
          this.rawClips.set(clip.name, pruned);
        }
      }),
      ...weaponIds.map(async (id) => {
        const gltf = await this.loader.loadAsync(`/assets/arpg/weapons/${id}.gltf`);
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = false;
            obj.receiveShadow = false;
            obj.frustumCulled = false;
            if (obj.material instanceof THREE.MeshStandardMaterial) {
              obj.material.side = THREE.FrontSide;
              obj.material.roughness = Math.max(0.42, obj.material.roughness);
            }
          }
        });
        this.weaponTemplates.set(id, gltf.scene);
      }),
    ]);

    for (const key of Object.keys(CLIP_CANDIDATES) as AnimKey[]) {
      for (const candidate of CLIP_CANDIDATES[key]) {
        const found = this.rawClips.get(candidate);
        if (found) {
          this.resolvedClips.set(key, found);
          break;
        }
      }
    }
  }

  private normalizeCharacterTemplate(scene: THREE.Group): void {
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.frustumCulled = false;
        if (obj.material instanceof THREE.MeshStandardMaterial) {
          obj.material.side = THREE.FrontSide;
          obj.material.roughness = 0.72;
          obj.material.metalness = 0.08;
        }
      }
    });
  }

  private getOrBuildPaletteMaterial(
    modelId: CharacterModelId,
    paletteId: string | undefined,
    sourceMat: THREE.MeshStandardMaterial,
  ): THREE.MeshStandardMaterial {
    const key = `${modelId}::${paletteId ?? 'default'}`;
    const existing = this.paletteMaterials.get(key);
    if (existing) return existing;

    const mat = sourceMat.clone();
    mat.side = THREE.FrontSide;
    mat.roughness = 0.70;
    mat.metalness = 0.08;

    const recipe = paletteId ? KAYKIT_PALETTES[paletteId] : undefined;
    if (recipe && sourceMat.map) {
      const recolored = buildRecoloredKayKitTexture(sourceMat.map, recipe);
      if (recolored) {
        mat.map = recolored;
        mat.needsUpdate = true;
      }
    }
    this.paletteMaterials.set(key, mat);
    return mat;
  }

  private getGlowMaterial(colorHex: number): THREE.MeshBasicMaterial {
    let mat = this.glowMaterials.get(colorHex);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color: colorHex, toneMapped: false });
      this.glowMaterials.set(colorHex, mat);
    }
    return mat;
  }

  public cloneWeaponMesh(id: WeaponAssetId): THREE.Group | null {
    const tpl = this.weaponTemplates.get(id);
    if (!tpl) return null;
    const clone = tpl.clone(true);
    const fix = WEAPON_SOCKET_FIX[id];
    if (fix?.pos) clone.position.set(fix.pos[0], fix.pos[1], fix.pos[2]);
    if (fix?.rot) clone.rotation.set(fix.rot[0], fix.rot[1], fix.rot[2]);
    if (fix?.scale) clone.scale.setScalar(fix.scale);
    return clone;
  }

  public spawnActor(opts: {
    model: CharacterModelId;
    paletteId?: string;
    scale?: number;
    hideParts?: string[];
    eyeGlowHex?: number;
    rightWeapon?: WeaponAssetId;
    leftWeapon?: WeaponAssetId;
    castShadow?: boolean;
  }): SpawnedActor {
    const tpl = this.charTemplates.get(opts.model);
    if (!tpl) {
      throw new Error(`Character template not loaded: ${opts.model}`);
    }

    const wrapper = new THREE.Group();
    const scale = opts.scale ?? 1.0;
    wrapper.scale.setScalar(scale);

    const modelRoot = SkeletonUtils.clone(tpl);
    wrapper.add(modelRoot);

    const hideSet = new Set(opts.hideParts ?? []);
    const bodyMeshes: THREE.Mesh[] = [];
    let primarySourceMat: THREE.MeshStandardMaterial | null = null;
    let handRight: THREE.Object3D | null = null;
    let handLeft: THREE.Object3D | null = null;

    modelRoot.traverse((obj) => {
      const lower = obj.name.toLowerCase();
      if (lower === 'handslot.r' || lower === 'handslotr') handRight = obj;
      if (lower === 'handslot.l' || lower === 'handslotl') handLeft = obj;
      if (hideSet.has(obj.name)) {
        obj.visible = false;
      }
      if (obj instanceof THREE.Mesh) {
        obj.frustumCulled = false;
        obj.castShadow = Boolean(opts.castShadow);
        obj.receiveShadow = false;
        const mat = obj.material as THREE.MeshStandardMaterial;
        if (mat && mat.name === 'Glow') {
          if (opts.eyeGlowHex !== undefined) {
            obj.material = this.getGlowMaterial(opts.eyeGlowHex);
          }
        } else if (mat && mat instanceof THREE.MeshStandardMaterial) {
          if (!primarySourceMat) primarySourceMat = mat;
          bodyMeshes.push(obj);
        }
      }
    });

    const baseMaterial = primarySourceMat
      ? this.getOrBuildPaletteMaterial(opts.model, opts.paletteId, primarySourceMat)
      : new THREE.MeshStandardMaterial({ color: 0xcccccc });

    for (const mesh of bodyMeshes) {
      mesh.material = baseMaterial;
    }

    const mixer = new THREE.AnimationMixer(modelRoot);
    const actions = new Map<AnimKey, THREE.AnimationAction>();
    for (const [key, clip] of this.resolvedClips.entries()) {
      actions.set(key, mixer.clipAction(clip));
    }

    const hitFlashMat = this.hitFlashMat;
    const bank = this;

    const actor: SpawnedActor = {
      root: wrapper,
      modelRoot,
      mixer,
      handRight,
      handLeft,
      bodyMeshes,
      baseMaterial,
      currentAnim: null,
      currentAction: null,
      flashTimer: 0,
      baseScale: scale,

      setWeapons(right?: WeaponAssetId, left?: WeaponAssetId) {
        if (this.handRight) {
          this.handRight.clear();
          if (right) {
            const w = bank.cloneWeaponMesh(right);
            if (w) this.handRight.add(w);
          }
        }
        if (this.handLeft) {
          this.handLeft.clear();
          if (left) {
            const w = bank.cloneWeaponMesh(left);
            if (w) this.handLeft.add(w);
          }
        }
      },

      play(key, playOpts = {}) {
        if (this.currentAnim === key && !playOpts.force) return;
        const next = actions.get(key);
        if (!next) return;
        const loop = playOpts.loop ?? true;
        const fade = playOpts.fade ?? 0.12;
        const strideComp = key === 'run' ? Math.pow(this.baseScale, -0.3) : 1.0;
        const speed = (playOpts.speed ?? 1.0) * strideComp;

        next.reset();
        next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
        next.clampWhenFinished = !loop;
        next.timeScale = speed;
        next.enabled = true;
        if (this.currentAction && this.currentAction !== next && fade > 0) {
          next.crossFadeFrom(this.currentAction, fade, false);
        }
        next.play();
        this.currentAnim = key;
        this.currentAction = next;
      },

      triggerHitFlash(duration = 0.085) {
        if (this.flashTimer <= 0) {
          for (const m of this.bodyMeshes) m.material = hitFlashMat;
        }
        this.flashTimer = Math.max(this.flashTimer, duration);
      },

      update(dt, throttleSkip = false) {
        if (this.flashTimer > 0) {
          this.flashTimer -= dt;
          if (this.flashTimer <= 0) {
            this.flashTimer = 0;
            for (const m of this.bodyMeshes) m.material = this.baseMaterial;
          }
        }
        if (!throttleSkip) {
          this.mixer.update(dt);
        }
      },
    };

    actor.setWeapons(opts.rightWeapon, opts.leftWeapon);
    actor.play('idle', { loop: true, fade: 0 });
    return actor;
  }
}
