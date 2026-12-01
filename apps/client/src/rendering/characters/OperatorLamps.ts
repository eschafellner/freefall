import * as T from 'three';

const LENGTH = 15;
const ANGLE = .36;

/**
 * Waffenlampen der Operatoren: ab der Dämmerung je ein Spotlicht an der Mündung in Blickrichtung und ein schwacher
 * Lichtkegel im Dunst, für alle Mitspieler sichtbar. Die Lichter bleiben immer in der Szene (Stärke 0 bei Tag), damit
 * der Wechsel von Tag zu Nacht keine Shader neu übersetzen lässt.
 */
export class OperatorLamps {
  private readonly lamps: { light: T.SpotLight; beam: T.Mesh<T.BufferGeometry, T.ShaderMaterial>; on: boolean; local: boolean }[];
  private readonly geometry: T.BufferGeometry;
  private readonly aim = new T.Vector3();
  private readonly view = new T.Vector3();

  private readonly scene: T.Scene;

  constructor(scene: T.Scene, count: number) {
    this.scene = scene;
    const radius = Math.tan(ANGLE) * LENGTH;
    this.geometry = new T.CylinderGeometry(radius, .035, LENGTH, 24, 1, true).translate(0, LENGTH / 2, 0).rotateX(Math.PI / 2);
    this.lamps = Array.from({ length: count }, () => {
      const light = new T.SpotLight(0xe8efff, 0, 42, ANGLE, .6, 1.3);
      light.name = 'Operator lamp';
      light.castShadow = false;
      const material = new T.ShaderMaterial({
        uniforms: { strength: { value: 0 }, length: { value: LENGTH } },
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
        vertexShader: `
          uniform float length;
          varying float along;
          varying float facing;
          void main() {
            along = position.z / length;
            vec4 view = modelViewMatrix * vec4(position, 1.);
            vec3 normal = normalize(normalMatrix * normal);
            facing = abs(dot(normal, normalize(-view.xyz)));
            gl_Position = projectionMatrix * view;
          }
        `,
        fragmentShader: `
          uniform float strength;
          varying float along;
          varying float facing;
          void main() {
            float fade = pow(1. - clamp(along, 0., 1.), 1.7) * smoothstep(0., .04, along);
            gl_FragColor = vec4(vec3(.78, .84, 1.) * strength * fade * facing * facing, 1.);
          }
        `,
      });
      const beam = new T.Mesh(this.geometry, material);
      beam.name = 'Operator lamp beam';
      beam.frustumCulled = false;
      beam.renderOrder = 120;
      beam.visible = false;
      scene.add(light, light.target, beam);
      return { light, beam, on: false, local: false };
    });
  }

  begin(): void { for (const lamp of this.lamps) lamp.on = false; }

  /** Lampe eines Slots: Mündung in Weltkoordinaten und Blickrichtung (yaw/pitch wie die Eingabe). */
  place(slot: number, muzzle: T.Vector3, yaw: number, pitch: number, local: boolean): void {
    const lamp = this.lamps[slot];
    if (!lamp) return;
    const aim = this.aim.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    lamp.on = true;
    lamp.local = local;
    lamp.light.position.copy(muzzle).addScaledVector(aim, .12);
    lamp.light.target.position.copy(lamp.light.position).addScaledVector(aim, 10);
    lamp.light.target.updateMatrixWorld();
    lamp.beam.position.copy(lamp.light.position);
    lamp.beam.lookAt(lamp.light.target.position);
  }

  /** `night`: 0 bei Tag … 1 bei Nacht. */
  end(night: number, camera: T.Camera): void {
    const level = T.MathUtils.smoothstep(night, .3, .8);
    camera.getWorldDirection(this.view);
    for (const lamp of this.lamps) {
      const strength = lamp.on ? level : 0;
      lamp.light.intensity = strength * 70;
      lamp.light.visible = true;
      // Der eigene Kegel liegt fast in der Blickachse: schwächer, damit er nicht das Bild verschleiert.
      const along = lamp.on ? Math.abs(this.view.dot(this.aim.set(0, 0, 1).applyQuaternion(lamp.beam.quaternion))) : 0;
      const beam = strength * (lamp.local ? .05 : .09) * (1 - .6 * along ** 4);
      lamp.beam.visible = beam > .002;
      lamp.beam.material.uniforms.strength.value = beam;
    }
  }

  dispose(): void {
    for (const lamp of this.lamps) {
      this.scene.remove(lamp.light, lamp.light.target, lamp.beam);
      lamp.light.dispose();
      lamp.beam.material.dispose();
    }
    this.geometry.dispose();
  }
}
