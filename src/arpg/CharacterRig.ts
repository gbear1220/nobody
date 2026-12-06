import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { buildRecoloredKayKitTexture, KAYKIT_PALETTES } from './PaletteRecolor';
import type { CharacterModelId, WeaponAssetId } from './types';

export type AnimKey =
  | 'idle'
  | 'run'
  | 'slash_diag'
  | 'slash_horiz'
  | 'chop_1h'
  | 'chop_jump'
  | 'chop_heavy'
  | 'stab'
  | 'spin'
  | 'block'
  | 'bow_shoot'
  | 'magic_shoot'
  | 'magic_cast'
  | 'crouch'
  | 'jump_short'
  | 'hit_a'
  | 'hit_b'
  | 'death'
  | 'awaken'
  | 'taunt';

const CLIP_CANDIDATES: Record<AnimKey, string[]> = {
  idle: ['Idle_A', 'Skeletons_Idle', 'Idle_B'],
  run: ['Running_A', 'Running_B', 'Walking_A'],
  slash_diag: ['Melee_1H_Attack_Slice_Diagonal', 'Melee_1H_Attack_Slice_Horizontal'],
  slash_horiz: ['Melee_1H_Attack_Slice_Horizontal', 'Melee_1H_Attack_Slice_Diagonal'],
  chop_1h: ['Melee_1H_Attack_Chop', 'Melee_1H_Attack_Slice_Horizontal'],
  chop_jump: ['Melee_1H_Attack_Jump_Chop', 'Melee_1H_Attack_Chop'],
  chop_heavy: ['Melee_2H_Attack_Chop', 'Melee_1H_Attack_Chop'],
  stab: ['Melee_1H_Attack_Stab', 'Melee_2H_Attack_Stab'],
  spin: ['Melee_2H_Attack_Spinning', 'Melee_2H_Attack_Spin'],
  block: ['Melee_Block_Attack', 'Melee_Block', 'Melee_Blocking'],
  bow_shoot: ['Ranged_2H_Shoot', 'Ranged_Bow_Release', 'Ranged_1H_Shoot'],
  magic_shoot: ['Ranged_Magic_Shoot', 'Ranged_1H_Shoot'],
  magic_cast: ['Ranged_Magic_Spellcasting', 'Ranged_Magic_Raise', 'Ranged_Magic_Summon'],
  crouch: ['Crouching', 'Jump_Full_Short', 'Dodge_Forward'],
  jump_short: ['Jump_Full_Short', 'Dodge_Forward'],
  hit_a: ['Hit_A', 'Hit_B'],
  hit_b: ['Hit_B', 'Hit_A'],
  death: ['Death_A', 'Death_B', 'Skeletons_Death'],
  awaken: ['Skeletons_Awaken_Floor', 'Spawn_Ground', 'Idle_A'],
  taunt: ['Skeletons_Taunt', 'Idle_B'],
};

interface SocketTransform {
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: number;
  tipLength?: number;
}

const WEAPON_SOCKET_FIX: Partial<Record<WeaponAssetId, SocketTransform>> = {
  'skel/Skeleton_Blade': { pos: [0, 0.02, 0], scale: 1.05, tipLength: 1.35 },
  'skel/Skeleton_Axe': { pos: [0, 0.04, 0], scale: 1.08, tipLength: 1.45 },
  'bits/sword_E': { pos: [0, 0.08, 0], scale: 1.12, tipLength: 1.75 },
  'bits/sword_B': { pos: [0, 0.05, 0], scale: 1.05, tipLength: 1.45 },
  'bits/axe_C': { pos: [0, 0.08, 0], scale: 1.08, tipLength: 1.55 },
  'bits/hammer_B': { pos: [0, 0.08, 0], scale: 1.08, tipLength: 1.55 },
  'bits/halberd': { pos: [0, 0.14, 0], scale: 1.12, tipLength: 2.1 },
  'bits/staff_B': { pos: [0, 0.1, 0], scale: 1.05, tipLength: 1.7 },
  'bits/shield_C': { rot: [0, Math.PI / 2, 0], scale: 1.0 },
  'adv/sword_1handed': { pos: [0, 0.02, 0], scale: 1.05, tipLength: 1.4 },
  'adv/sword_2handed': { pos: [0, 0.08, 0], scale: 1.1, tipLength: 1.9 },
  'adv/axe_2handed': { pos: [0, 0.08, 0], scale: 1.1, tipLength: 1.7 },
  'adv/spellbook_open': { pos: [0, 0.06, 0.05], rot: [0.35, 0, 0], scale: 0.92 },
};

export interface SpawnedActor {
  /** Outer wrapper: world position, Y rotation, and uniform scale (Colossus/Boss safe!) */
  root: THREE.Group;
  /** Roll/jolt pivot sitting inside root so 360° pitch somersault rotates around hip center */
  rollPivot: THREE.Group;
  modelRoot: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  handRight: THREE.Object3D | null;
  handLeft: THREE.Object3D | null;
  bodyMeshes: THREE.Mesh[];
  glowMeshes: THREE.Mesh[];
  baseMaterial: THREE.MeshStandardMaterial;
  currentAnim: AnimKey | null;
  currentAction: THREE.AnimationAction | null;
  flashTimer: number;
  joltTimer: number;
  joltIntensity: number;
  baseScale: number;
  weaponTipLength: number;
  setWeapons(right?: WeaponAssetId, left?: WeaponAssetId): void;
  play(key: AnimKey, opts?: { loop?: boolean; fade?: number; speed?: number; force?: boolean; startTime?: number }): void;
  triggerHitFlash(duration?: number, jolt?: number): void;
  /** Progress in [0..1] during 360° forward somersault roll, or null when upright */
  setRollPose(progress01: number | null): void;
  /** Smooth Colossus transformation: grows larger + crimson-gold molten armor + cyan-gold eyes! */
  setColossusVisual(ratio01: number): void;
  /** Exact world-space [hilt, tip] of the equipped right-hand weapon for 3D swept blade ribbon */
  getWeaponWorldSegment(outBase: THREE.Vector3, outTip: THREE.Vector3): boolean;
  getLeftWeaponWorldSegment(outBase: THREE.Vector3, outTip: THREE.Vector3): boolean;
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
  private readonly hitFlashMat = new THREE.MeshBasicMaterial({ color: 0xfff4e0 });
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
      'skel/Skeleton_Shield_Large_A',
      'skel/Skeleton_Shield_Small_A',
      'bits/sword_B',
      'bits/sword_E',
      'bits/axe_C',
      'bits/hammer_B',
      'bits/halberd',
      'bits/staff_B',
      'bits/shield_C',
    ];

    await Promise.all([
      ...charIds.map(async (id) => {
        const gltf = await this.loader.loadAsync(`/assets/arpg/characters/${id}.glb`);
        this.normalizeCharacterTemplate(gltf.scene);
        this.charTemplates.set(id, gltf.scene);
      }),
      ...animPacks.map(async (pack) => {
        const gltf = await this.loader.loadAsync(`/assets/arpg/animations/${pack}.glb`);
        for (const clip of gltf.animations) {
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
            obj.castShadow = true;
            obj.receiveShadow = false;
            obj.frustumCulled = false;
            if (obj.material instanceof THREE.MeshStandardMaterial) {
              obj.material.side = THREE.FrontSide;
              obj.material.roughness = Math.max(0.38, obj.material.roughness);
              obj.material.metalness = Math.max(0.28, obj.material.metalness);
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
          obj.material.roughness = 0.68;
          obj.material.metalness = 0.12;
        }
      }
    });
  }

  private getOrBuildPaletteMaterial(
    modelId: CharacterModelId,
    paletteId: string | undefined,
    sourceMat: THREE.MeshStandardMaterial,
    uniqueClone = false,
  ): THREE.MeshStandardMaterial {
    const key = `${modelId}::${paletteId ?? 'default'}`;
    if (!uniqueClone) {
      const existing = this.paletteMaterials.get(key);
      if (existing) return existing;
    }

    const mat = sourceMat.clone();
    mat.side = THREE.FrontSide;
    mat.roughness = 0.66;
    mat.metalness = 0.14;

    const recipe = paletteId ? KAYKIT_PALETTES[paletteId] : undefined;
    if (recipe && sourceMat.map) {
      const recolored = buildRecoloredKayKitTexture(sourceMat.map, recipe);
      if (recolored) {
        mat.map = recolored;
        mat.needsUpdate = true;
      }
    }
    if (!uniqueClone) this.paletteMaterials.set(key, mat);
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
    uniqueMaterial?: boolean;
  }): SpawnedActor {
    const tpl = this.charTemplates.get(opts.model);
    if (!tpl) {
      throw new Error(`Character template not loaded: ${opts.model}`);
    }

    const wrapper = new THREE.Group();
    const scale = opts.scale ?? 1.0;
    wrapper.scale.setScalar(scale);

    // Pivot sits at hip height (y=0.72) so 360° roll rotates cleanly around the character's center of mass!
    const rollPivot = new THREE.Group();
    rollPivot.position.set(0, 0.72, 0);
    wrapper.add(rollPivot);

    const modelRoot = SkeletonUtils.clone(tpl);
    modelRoot.position.set(0, -0.72, 0);
    rollPivot.add(modelRoot);

    const hideSet = new Set(opts.hideParts ?? []);
    const bodyMeshes: THREE.Mesh[] = [];
    const glowMeshes: THREE.Mesh[] = [];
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
          glowMeshes.push(obj);
        } else if (mat && mat instanceof THREE.MeshStandardMaterial) {
          if (!primarySourceMat) primarySourceMat = mat;
          bodyMeshes.push(obj);
        }
      }
    });

    const baseMaterial = primarySourceMat
      ? this.getOrBuildPaletteMaterial(opts.model, opts.paletteId, primarySourceMat, Boolean(opts.uniqueMaterial))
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
    const defaultEyeMat = opts.eyeGlowHex !== undefined ? this.getGlowMaterial(opts.eyeGlowHex) : null;
    const colossusEyeMat = this.getGlowMaterial(0x63e6ff);
    const normalColor = new THREE.Color(0xffffff);
    const colossusColor = new THREE.Color(0xffb070);
    const colossusEmissive = new THREE.Color(0x552208);
    const zeroEmissive = new THREE.Color(0x000000);
    const tmpLocalTip = new THREE.Vector3();

    const actor: SpawnedActor = {
      root: wrapper,
      rollPivot,
      modelRoot,
      mixer,
      handRight,
      handLeft,
      bodyMeshes,
      glowMeshes,
      baseMaterial,
      currentAnim: null,
      currentAction: null,
      flashTimer: 0,
      joltTimer: 0,
      joltIntensity: 0,
      baseScale: scale,
      weaponTipLength: 1.45,

      setWeapons(right?: WeaponAssetId, left?: WeaponAssetId) {
        if (this.handRight) {
          this.handRight.clear();
          if (right) {
            const w = bank.cloneWeaponMesh(right);
            if (w) this.handRight.add(w);
            this.weaponTipLength = WEAPON_SOCKET_FIX[right]?.tipLength ?? 1.45;
          }
        }
        if (this.handLeft) {
          this.handLeft.clear();
          if (left) {
            const w = bank.cloneWeaponMesh(left);
            if (w) {
              // Mirror axes/swords cleanly when dual-wielding in the left hand!
              if (left === 'skel/Skeleton_Axe' || left === 'adv/axe_1handed' || left === 'bits/axe_C') {
                w.scale.x *= -1;
              }
              this.handLeft.add(w);
            }
          }
        }
      },

      play(key, playOpts = {}) {
        if (this.currentAnim === key && !playOpts.force) return;
        const next = actions.get(key);
        if (!next) return;
        const loop = playOpts.loop ?? true;
        const fade = playOpts.fade ?? 0.1;
        const strideComp = key === 'run' ? Math.pow(this.baseScale, -0.28) : 1.0;
        const speed = (playOpts.speed ?? 1.0) * strideComp;

        next.reset();
        if (playOpts.startTime && playOpts.startTime > 0) {
          next.time = playOpts.startTime;
        }
        next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
        next.clampWhenFinished = !loop;
        next.timeScale = speed;
        next.enabled = true;
        next.setEffectiveWeight(1);
        if (this.currentAction && this.currentAction !== next) {
          if (fade > 0) {
            next.crossFadeFrom(this.currentAction, fade, false);
          } else {
            mixer.stopAllAction();
          }
        }
        next.play();
        this.currentAnim = key;
        this.currentAction = next;
      },

      triggerHitFlash(duration = 0.09, jolt = 0.16) {
        if (this.flashTimer <= 0) {
          for (const m of this.bodyMeshes) m.material = hitFlashMat;
        }
        this.flashTimer = Math.max(this.flashTimer, duration);
        this.joltTimer = 0.13;
        this.joltIntensity = Math.max(this.joltIntensity, jolt);
      },

      setRollPose(progress01: number | null) {
        if (progress01 === null) {
          this.rollPivot.rotation.x = 0;
          this.rollPivot.position.y = 0.72;
          this.rollPivot.scale.set(1, 1, 1);
          return;
        }
        const t = Math.max(0, Math.min(1, progress01));
        // Ease-in-out full 360° forward somersault!
        const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        this.rollPivot.rotation.x = eased * Math.PI * 2;
        // Tuck down at launch, small vault arc mid-roll, crisp landing squash at end
        const hop = Math.sin(t * Math.PI) * 0.28;
        const landingSquash = t > 0.82 ? Math.sin(((t - 0.82) / 0.18) * Math.PI) * 0.16 : 0;
        this.rollPivot.position.y = 0.62 + hop - landingSquash * 0.35;
        this.rollPivot.scale.set(1 + landingSquash * 0.6, 1 - landingSquash, 1 + landingSquash * 0.6);
      },

      setColossusVisual(ratio01: number) {
        const r = Math.max(0, Math.min(1, ratio01));
        const targetScale = this.baseScale * (1 + r * 0.48);
        this.root.scale.setScalar(targetScale);
        this.baseMaterial.color.copy(normalColor).lerp(colossusColor, r);
        this.baseMaterial.emissive.copy(zeroEmissive).lerp(colossusEmissive, r);
        this.baseMaterial.emissiveIntensity = 1.0 + r * 1.1;
        for (const gm of this.glowMeshes) {
          gm.material = r > 0.35 ? colossusEyeMat : (defaultEyeMat ?? gm.material);
        }
      },

      getWeaponWorldSegment(outBase: THREE.Vector3, outTip: THREE.Vector3): boolean {
        if (!this.handRight) return false;
        this.root.updateMatrixWorld(true);
        this.handRight.getWorldPosition(outBase);
        // KayKit weapons extend along +Y in handslot.r local space
        tmpLocalTip.set(0, this.weaponTipLength, 0);
        this.handRight.localToWorld(tmpLocalTip);
        outTip.copy(tmpLocalTip);
        return true;
      },

      getLeftWeaponWorldSegment(outBase: THREE.Vector3, outTip: THREE.Vector3): boolean {
        if (!this.handLeft) return false;
        this.root.updateMatrixWorld(true);
        this.handLeft.getWorldPosition(outBase);
        tmpLocalTip.set(0, this.weaponTipLength, 0);
        this.handLeft.localToWorld(tmpLocalTip);
        outTip.copy(tmpLocalTip);
        return true;
      },

      update(dt, throttleSkip = false) {
        if (this.flashTimer > 0) {
          this.flashTimer -= dt;
          if (this.flashTimer <= 0) {
            this.flashTimer = 0;
            for (const m of this.bodyMeshes) m.material = this.baseMaterial;
          }
        }
        if (this.joltTimer > 0) {
          this.joltTimer = Math.max(0, this.joltTimer - dt);
          const s = (this.joltTimer / 0.13) * this.joltIntensity;
          this.modelRoot.position.x = (Math.random() - 0.5) * s * 1.4;
          this.modelRoot.position.z = (Math.random() - 0.5) * s * 1.4;
          const squash = 1 + s * 0.65;
          this.modelRoot.scale.set(squash, 1 - s * 0.38, squash);
          if (this.joltTimer <= 0) {
            this.modelRoot.position.set(0, -0.72, 0);
            this.modelRoot.scale.set(1, 1, 1);
            this.joltIntensity = 0;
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
