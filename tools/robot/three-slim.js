// Only what /robot uses, so esbuild can drop the rest of three.js (npm run vendor).
export {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide,
  DynamicDrawUsage, Group, InterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, NeutralToneMapping, PCFShadowMap, PerspectiveCamera,
  PlaneGeometry, PMREMGenerator, Raycaster, Scene, ShaderMaterial, ShadowMaterial, Sphere,
  SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
