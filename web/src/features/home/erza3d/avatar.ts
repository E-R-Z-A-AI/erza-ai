// ERZA's VRM model and what keeps her alive: arms at rest instead of the T-pose, breathing, blinking,
// her mouth moving with her voice, her eyes on the viewer. Hair and clothes swing by the model's own spring bones.

import { Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm';

const ARM_DOWN = 1.15;
const FOREARM_BEND = 0.18;

export interface Avatar {
  root: Object3D;
  head: Vector3;
  update(dt: number, t: number, life: { blink: number; mouth: number; think: number; listen: number }, eyes: Object3D): void;
  dispose(): void;
}

export async function loadAvatar(url: string): Promise<Avatar> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.loadAsync(url);
  const vrm = gltf.userData.vrm as VRM | undefined;
  if (!vrm) throw new Error('not a VRM model');
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  // VRM 0.x models face away from the camera; this turns them to face it like VRM 1.0 ones.
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse((o) => { o.frustumCulled = false; });

  const bone = (name: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(name);
  const pose = () => {
    bone('leftUpperArm')?.rotation.set(0, 0, -ARM_DOWN);
    bone('rightUpperArm')?.rotation.set(0, 0, ARM_DOWN);
    bone('leftLowerArm')?.rotation.set(0, -FOREARM_BEND, 0);
    bone('rightLowerArm')?.rotation.set(0, FOREARM_BEND, 0);
  };
  pose();
  vrm.update(0);
  const head = new Vector3();
  (vrm.humanoid.getRawBoneNode('head') ?? vrm.scene).getWorldPosition(head);

  const has = (name: string) => vrm.expressionManager?.getExpression(name) != null;
  const mouthName = has('aa') ? 'aa' : 'a';

  return {
    root: vrm.scene,
    head,
    update(dt, t, life, eyes) {
      pose();
      const breath = Math.sin(t * 1.1);
      const chest = bone('chest') ?? bone('spine');
      if (chest) chest.rotation.x = 0.02 * breath;
      const neck = bone('neck');
      if (neck) { neck.rotation.x = -0.06 * life.think + 0.04 * life.listen; neck.rotation.z = 0.03 * Math.sin(t * 0.4) + 0.05 * life.listen; }
      const em = vrm.expressionManager;
      if (em) {
        em.setValue('blink', life.blink);
        em.setValue(mouthName, life.mouth);
        if (has('happy')) em.setValue('happy', 0.15 * life.listen);
      }
      if (vrm.lookAt) vrm.lookAt.target = eyes;
      vrm.update(dt);
    },
    dispose() { VRMUtils.deepDispose(vrm.scene); },
  };
}
