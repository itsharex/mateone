import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Boxes,
  Camera,
  Code2,
  Download,
  Grid3x3,
  Loader2,
  MapPin,
  Orbit,
  Play,
  RotateCcw,
  Sun,
  Moon,
  Sunset,
  Layers,
  Image as ImageIcon,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  compileBlenderArtifact,
  createArtifactComment,
  getArtifactSource,
  resolveBlobUrl,
  type ArtifactMeta,
  type CameraBookmark,
  type CommentAnchor,
  type CommentThreadView,
  type Scene3dManifest,
} from './artifactsApi';

export type LightingPreset = 'studio' | 'sunset' | 'night' | 'clay';

interface Artifact3dStudioViewerProps {
  meta: ArtifactMeta;
  viewedVersion: number;
  comments: CommentThreadView[];
  focusAnchor: Extract<CommentAnchor, { type: 'spatial3d' }> | null;
  blenderAvailable: boolean;
  onCompiledNewVersion: (version: number) => void;
  onCommentCreated: () => void;
}

export function Artifact3dStudioViewer({
  meta,
  viewedVersion,
  comments,
  focusAnchor,
  blenderAvailable,
  onCompiledNewVersion,
  onCommentCreated,
}: Artifact3dStudioViewerProps) {
  const { t } = useI18n();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<import('three').PerspectiveCamera | null>(null);
  const controlsRef = useRef<import('three/examples/jsm/controls/OrbitControls.js').OrbitControls | null>(null);
  const modelRootRef = useRef<import('three').Object3D | null>(null);
  const pinGroupRef = useRef<import('three').Group | null>(null);
  const gridRef = useRef<import('three').GridHelper | null>(null);
  const bboxHelperRef = useRef<import('three').BoxHelper | null>(null);
  const lightsRef = useRef<{
    scene: import('three').Scene;
    hemi: import('three').HemisphereLight;
    key: import('three').DirectionalLight;
    fill: import('three').DirectionalLight;
    rim: import('three').DirectionalLight;
  } | null>(null);
  const origMaterialsRef = useRef<WeakMap<import('three').Mesh, import('three').Material | import('three').Material[]>>(new WeakMap());
  const clayMatRef = useRef<import('three').MeshStandardMaterial | null>(null);
  const flyTargetRef = useRef<{
    pos: [number, number, number];
    target: [number, number, number];
    progress: number;
  } | null>(null);
  const autoOrbitRef = useRef(true);
  const pinModeRef = useRef(false);

  const [manifest, setManifest] = useState<Scene3dManifest | null>(null);
  const [bpyScript, setBpyScript] = useState<string>('');
  const [showScriptDrawer, setShowScriptDrawer] = useState(false);
  const [viewMode, setViewMode] = useState<'3d' | 'renders'>('3d');
  const [lighting, setLighting] = useState<LightingPreset>('studio');
  const [wireframe, setWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showBbox, setShowBbox] = useState(false);
  const [autoOrbit, setAutoOrbit] = useState(true);
  const [pinMode, setPinMode] = useState(false);
  const [pendingPin, setPendingPin] = useState<Extract<CommentAnchor, { type: 'spatial3d' }> | null>(null);
  const [pinNote, setPinNote] = useState('');
  const [pinSaving, setPinSaving] = useState(false);
  const [pinErr, setPinErr] = useState<string | null>(null);
  const [customBookmarks, setCustomBookmarks] = useState<CameraBookmark[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [compileErr, setCompileErr] = useState<string | null>(null);
  const [stats, setStats] = useState<{ meshes: number; triangles: number; materials: number }>({
    meshes: 0,
    triangles: 0,
    materials: 0,
  });

  useEffect(() => {
    autoOrbitRef.current = autoOrbit;
  }, [autoOrbit]);

  useEffect(() => {
    pinModeRef.current = pinMode;
  }, [pinMode]);

  // Load scene.mate3d.json and build_scene.py from viewed version
  useEffect(() => {
    let cancelled = false;
    void getArtifactSource(meta.id, viewedVersion)
      .then((res) => {
        if (cancelled) return;
        const mRaw = res.files['scene.mate3d.json'];
        if (mRaw) {
          try {
            const parsed = JSON.parse(mRaw) as Scene3dManifest;
            setManifest(parsed);
            if (parsed.lighting === 'sunset' || parsed.lighting === 'night' || parsed.lighting === 'clay' || parsed.lighting === 'studio') {
              setLighting(parsed.lighting);
            }
            setStats({
              meshes: parsed.meshCount || 0,
              triangles: parsed.triangleCount || 0,
              materials: parsed.materialCount || 0,
            });
          } catch {
            setManifest(null);
          }
        } else {
          setManifest(null);
        }
        setBpyScript(res.files['build_scene.py'] || '');
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [meta.id, viewedVersion]);

  const allBookmarks = useMemo(() => {
    const base = manifest?.cameraBookmarks || [
      { name: 'Hero', position: [8, 5, 9] as [number, number, number], target: [0, 1.8, 0] as [number, number, number], fov: 45 },
      { name: 'Aerial', position: [0, 12, 10] as [number, number, number], target: [0, 1, 0] as [number, number, number], fov: 45 },
      { name: 'Front', position: [0, 2.5, 10] as [number, number, number], target: [0, 1.8, 0] as [number, number, number], fov: 45 },
    ];
    return [...base, ...customBookmarks];
  }, [manifest, customBookmarks]);

  const flyTo = useCallback((pos: [number, number, number], target: [number, number, number]) => {
    setAutoOrbit(false);
    flyTargetRef.current = { pos, target, progress: 0 };
  }, []);

  useEffect(() => {
    if (focusAnchor) {
      flyTo(focusAnchor.cameraPos, focusAnchor.cameraTarget);
    }
  }, [focusAnchor, flyTo]);

  // Apply lighting preset
  useEffect(() => {
    const bundle = lightsRef.current;
    if (!bundle) return;
    const { scene, hemi, key, fill, rim } = bundle;
    import('three').then((THREE) => {
      if (lighting === 'studio') {
        scene.background = new THREE.Color(0x11151f);
        hemi.color.setHex(0xf8fafc);
        hemi.groundColor.setHex(0x334155);
        hemi.intensity = 1.15;
        key.color.setHex(0xffffff);
        key.intensity = 2.0;
        key.position.set(10, 16, 12);
        fill.color.setHex(0xcbd5e1);
        fill.intensity = 0.85;
        rim.color.setHex(0x93c5fd);
        rim.intensity = 0.7;
      } else if (lighting === 'sunset') {
        scene.background = new THREE.Color(0x1b1526);
        hemi.color.setHex(0xffd6a5);
        hemi.groundColor.setHex(0x2c2238);
        hemi.intensity = 0.9;
        key.color.setHex(0xff9e5e);
        key.intensity = 2.6;
        key.position.set(14, 7, 10);
        fill.color.setHex(0x8ecae6);
        fill.intensity = 0.7;
        rim.color.setHex(0xffb703);
        rim.intensity = 0.95;
      } else if (lighting === 'night') {
        scene.background = new THREE.Color(0x060a14);
        hemi.color.setHex(0x38bdf8);
        hemi.groundColor.setHex(0x0f172a);
        hemi.intensity = 0.5;
        key.color.setHex(0x93c5fd);
        key.intensity = 1.3;
        key.position.set(-10, 14, 8);
        fill.color.setHex(0x1d4ed8);
        fill.intensity = 0.65;
        rim.color.setHex(0x2dd4bf);
        rim.intensity = 1.25;
      } else {
        scene.background = new THREE.Color(0xe2e8f0);
        hemi.color.setHex(0xffffff);
        hemi.groundColor.setHex(0x94a3b8);
        hemi.intensity = 1.3;
        key.color.setHex(0xf8fafc);
        key.intensity = 1.8;
        key.position.set(9, 14, 11);
        fill.color.setHex(0xe2e8f0);
        fill.intensity = 0.75;
        rim.color.setHex(0xcbd5e1);
        rim.intensity = 0.55;
      }

      if (modelRootRef.current) {
        modelRootRef.current.traverse((child) => {
          const mesh = child as import('three').Mesh;
          if (!mesh.isMesh) return;
          if (lighting === 'clay') {
            if (!clayMatRef.current) {
              clayMatRef.current = new THREE.MeshStandardMaterial({
                color: 0xd6d3d1,
                roughness: 0.78,
                metalness: 0.02,
              });
            }
            clayMatRef.current.wireframe = wireframe;
            mesh.material = clayMatRef.current;
          } else {
            const orig = origMaterialsRef.current.get(mesh);
            if (orig) mesh.material = orig;
          }
        });
      }
    }).catch(() => {});
  }, [lighting, wireframe]);

  // Wireframe update
  useEffect(() => {
    const root = modelRootRef.current;
    if (!root) return;
    root.traverse((child) => {
      const mesh = child as import('three').Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if ('wireframe' in m) {
          (m as import('three').MeshStandardMaterial).wireframe = wireframe;
          m.needsUpdate = true;
        }
      }
    });
  }, [wireframe]);

  useEffect(() => {
    if (gridRef.current) gridRef.current.visible = showGrid;
  }, [showGrid]);

  useEffect(() => {
    if (bboxHelperRef.current) bboxHelperRef.current.visible = showBbox;
  }, [showBbox]);

  // Sync 3D pin markers for comment anchors
  useEffect(() => {
    const group = pinGroupRef.current;
    if (!group) return;
    let disposed = false;
    const prevChildren = [...group.children];
    for (const c of prevChildren) {
      group.remove(c);
      const m = c as import('three').Mesh;
      m.geometry?.dispose?.();
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) mat.dispose?.();
      }
    }
    void import('three').then((THREE) => {
      if (disposed || !pinGroupRef.current) return;
      const pinGeo = new THREE.SphereGeometry(0.16, 16, 16);
      const pinMatOpen = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.9,
      });
      const pinMatDone = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x047857,
        emissiveIntensity: 0.6,
      });
      let openUsed = false;
      let doneUsed = false;
      for (const cmt of comments) {
        if (cmt.anchor?.type !== 'spatial3d') continue;
        if (cmt.resolved) doneUsed = true;
        else openUsed = true;
        const sphere = new THREE.Mesh(pinGeo, cmt.resolved ? pinMatDone : pinMatOpen);
        sphere.position.set(
          cmt.anchor.position[0],
          cmt.anchor.position[1] + 0.14,
          cmt.anchor.position[2],
        );
        sphere.userData.anchor = cmt.anchor;
        group.add(sphere);
      }
      if (!openUsed) pinMatOpen.dispose();
      if (!doneUsed) pinMatDone.dispose();
      if (!openUsed && !doneUsed) pinGeo.dispose();
    });
    return () => {
      disposed = true;
    };
  }, [comments]);

  // Mount Three.js scene and load GLB (or procedural pavilion fallback)
  useEffect(() => {
    const container = mountRef.current;
    if (!container || viewMode !== '3d') return;

    let disposed = false;
    let rafId = 0;
    const cleanups: Array<() => void> = [];
    setLoading(true);
    setLoadErr(null);

    const boot = async () => {
      try {
        const [THREE, { OrbitControls }, { GLTFLoader }] = await Promise.all([
          import('three'),
          import('three/examples/jsm/controls/OrbitControls.js'),
          import('three/examples/jsm/loaders/GLTFLoader.js'),
        ]);
        if (disposed || !mountRef.current) return;

        const w = Math.max(container.clientWidth, 320);
        const h = Math.max(container.clientHeight, 320);
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x11151f);

        const camera = new THREE.PerspectiveCamera(45, w / h, 0.05, 500);
        camera.position.set(8, 5, 9);
        cameraRef.current = camera;

        const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(w, h);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;
        container.innerHTML = '';
        container.appendChild(renderer.domElement);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.07;
        controls.target.set(0, 1.8, 0);
        controlsRef.current = controls;

        const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.15);
        const key = new THREE.DirectionalLight(0xffffff, 2.0);
        key.position.set(10, 16, 12);
        const fill = new THREE.DirectionalLight(0xcbd5e1, 0.85);
        fill.position.set(-10, 6, -8);
        const rim = new THREE.DirectionalLight(0x93c5fd, 0.7);
        rim.position.set(0, 8, -14);
        scene.add(hemi, key, fill, rim);
        lightsRef.current = { scene, hemi, key, fill, rim };

        const grid = new THREE.GridHelper(20, 20, 0x475569, 0x1e293b);
        grid.visible = showGrid;
        scene.add(grid);
        gridRef.current = grid;

        const pinGroup = new THREE.Group();
        scene.add(pinGroup);
        pinGroupRef.current = pinGroup;

        const attachObject = (obj: import('three').Object3D) => {
          if (disposed) return;
          const box = new THREE.Box3().setFromObject(obj);
          if (!box.isEmpty()) {
            const size = box.getSize(new THREE.Vector3());
            const center = box.getCenter(new THREE.Vector3());
            const maxDim = Math.max(size.x, size.y, size.z, 0.01);
            const scale = 6 / maxDim;
            obj.scale.setScalar(scale);
            obj.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
          }

          let meshes = 0;
          let triangles = 0;
          const matSet = new Set<string>();
          obj.traverse((child) => {
            const mesh = child as import('three').Mesh;
            if (!mesh.isMesh) return;
            meshes += 1;
            origMaterialsRef.current.set(mesh, mesh.material);
            const geo = mesh.geometry;
            if (geo) {
              triangles += geo.index
                ? Math.floor(geo.index.count / 3)
                : Math.floor((geo.attributes.position?.count || 0) / 3);
            }
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const m of mats) {
              if (m?.uuid) matSet.add(m.uuid);
            }
          });
          setStats((prev) => ({
            meshes: meshes || prev.meshes,
            triangles: triangles || prev.triangles,
            materials: matSet.size || prev.materials,
          }));

          modelRootRef.current = obj;
          scene.add(obj);
          const helper = new THREE.BoxHelper(obj, 0x38bdf8);
          helper.visible = showBbox;
          scene.add(helper);
          bboxHelperRef.current = helper;

          const fitted = new THREE.Box3().setFromObject(obj);
          const fc = fitted.getCenter(new THREE.Vector3());
          controls.target.copy(fc);
          camera.position.set(fc.x + 7.2, fc.y + 4.4, fc.z + 8.2);
          controls.update();
          setLoading(false);
        };

        if (manifest?.glbAssetId) {
          const glbUrl = resolveBlobUrl(manifest.glbAssetId);
          const loader = new GLTFLoader();
          loader.load(
            glbUrl,
            (gltf) => attachObject(gltf.scene),
            undefined,
            (err) => {
              if (!disposed) {
                setLoadErr(err instanceof Error ? err.message : String(err));
                setLoading(false);
              }
            },
          );
        } else {
          // Procedural Classical Pavilion preview when Blender hasn't compiled yet
          const g = new THREE.Group();
          const stone = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.72 });
          const wood = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.38 });
          const roof = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.28, metalness: 0.18 });
          const gold = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.18, metalness: 0.9 });

          const plinth = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.5, 5.2), stone);
          plinth.name = 'Pavilion_Plinth';
          plinth.position.y = 0.25;
          g.add(plinth);
          for (const [x, z] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) {
            const p = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 2.6, 20), wood);
            p.name = 'Pavilion_Pillar';
            p.position.set(x, 1.8, z);
            g.add(p);
          }
          const lower = new THREE.Mesh(new THREE.ConeGeometry(3.4, 1.0, 4), roof);
          lower.name = 'Pavilion_LowerRoof';
          lower.rotation.y = Math.PI / 4;
          lower.position.y = 3.5;
          g.add(lower);
          const upper = new THREE.Mesh(new THREE.ConeGeometry(2.0, 1.15, 4), roof);
          upper.name = 'Pavilion_UpperRoof';
          upper.rotation.y = Math.PI / 4;
          upper.position.y = 4.45;
          g.add(upper);
          const finial = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 16), gold);
          finial.name = 'Pavilion_Finial';
          finial.position.y = 5.1;
          g.add(finial);
          attachObject(g);
        }

        // Raycaster for 3D spatial pin annotations
        const raycaster = new THREE.Raycaster();
        const pointer = new THREE.Vector2();
        const onCanvasClick = (ev: MouseEvent) => {
          if (!pinModeRef.current || !modelRootRef.current) return;
          const rect = renderer.domElement.getBoundingClientRect();
          pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
          pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointer, camera);
          const hits = raycaster.intersectObject(modelRootRef.current, true);
          if (hits.length === 0) return;
          const hit = hits[0];
          const n = hit.face?.normal ?? new THREE.Vector3(0, 1, 0);
          setPendingPin({
            type: 'spatial3d',
            meshName: hit.object.name || 'Mesh',
            position: [Number(hit.point.x.toFixed(3)), Number(hit.point.y.toFixed(3)), Number(hit.point.z.toFixed(3))],
            normal: [Number(n.x.toFixed(3)), Number(n.y.toFixed(3)), Number(n.z.toFixed(3))],
            cameraPos: [Number(camera.position.x.toFixed(3)), Number(camera.position.y.toFixed(3)), Number(camera.position.z.toFixed(3))],
            cameraTarget: [Number(controls.target.x.toFixed(3)), Number(controls.target.y.toFixed(3)), Number(controls.target.z.toFixed(3))],
          });
          setPinMode(false);
        };
        renderer.domElement.addEventListener('click', onCanvasClick);

        const ro = new ResizeObserver(() => {
          if (disposed || !mountRef.current) return;
          const nw = Math.max(mountRef.current.clientWidth, 240);
          const nh = Math.max(mountRef.current.clientHeight, 240);
          camera.aspect = nw / nh;
          camera.updateProjectionMatrix();
          renderer.setSize(nw, nh);
        });
        ro.observe(container);

        const animate = () => {
          if (disposed) return;
          rafId = requestAnimationFrame(animate);
          const fly = flyTargetRef.current;
          if (fly) {
            fly.progress = Math.min(1, fly.progress + 0.06);
            const ease = 1 - Math.pow(1 - fly.progress, 3);
            camera.position.lerp(new THREE.Vector3(...fly.pos), ease * 0.25);
            controls.target.lerp(new THREE.Vector3(...fly.target), ease * 0.25);
            if (fly.progress >= 1) flyTargetRef.current = null;
          } else if (autoOrbitRef.current) {
            controls.autoRotate = true;
            controls.autoRotateSpeed = 1.1;
          } else {
            controls.autoRotate = false;
          }
          controls.update();
          renderer.render(scene, camera);
        };
        animate();

        cleanups.push(
          () => ro.disconnect(),
          () => renderer.domElement.removeEventListener('click', onCanvasClick),
          () => controls.dispose(),
          () => {
            const seenGeos = new Set<import('three').BufferGeometry>();
            const seenMats = new Set<import('three').Material>();
            scene.traverse((child) => {
              const mesh = child as import('three').Mesh;
              if (mesh.geometry && !seenGeos.has(mesh.geometry)) {
                seenGeos.add(mesh.geometry);
                mesh.geometry.dispose();
              }
              if (mesh.material) {
                const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const m of mats) {
                  if (!seenMats.has(m)) {
                    seenMats.add(m);
                    m.dispose();
                  }
                }
              }
              const orig = origMaterialsRef.current.get(mesh);
              if (orig) {
                const origMats = Array.isArray(orig) ? orig : [orig];
                for (const m of origMats) {
                  if (!seenMats.has(m)) {
                    seenMats.add(m);
                    m.dispose();
                  }
                }
              }
            });
            if (clayMatRef.current) {
              if (!seenMats.has(clayMatRef.current)) clayMatRef.current.dispose();
              clayMatRef.current = null;
            }
          },
          () => renderer.dispose(),
          () => {
            if (renderer.domElement.parentNode === container) {
              container.removeChild(renderer.domElement);
            }
          },
        );
      } catch (e) {
        if (!disposed) {
          setLoadErr(e instanceof Error ? e.message : String(e));
          setLoading(false);
        }
      }
    };

    void boot();
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      for (const fn of cleanups) fn();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest?.glbAssetId, viewMode]);

  const handleSaveBookmark = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const bm: CameraBookmark = {
      name: `View ${customBookmarks.length + 1}`,
      position: [Number(cam.position.x.toFixed(2)), Number(cam.position.y.toFixed(2)), Number(cam.position.z.toFixed(2))],
      target: [Number(ctrl.target.x.toFixed(2)), Number(ctrl.target.y.toFixed(2)), Number(ctrl.target.z.toFixed(2))],
      fov: cam.fov,
    };
    setCustomBookmarks((prev) => [...prev, bm]);
  };

  const handleSnapshot = () => {
    const canvas = mountRef.current?.querySelector('canvas');
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${meta.title.replace(/\s+/g, '-')}-v${viewedVersion}.png`;
    a.click();
  };

  const handleSubmitPinComment = async () => {
    if (!pendingPin || !pinNote.trim() || pinSaving) return;
    setPinSaving(true);
    setPinErr(null);
    try {
      await createArtifactComment(meta.id, {
        version: viewedVersion,
        body: pinNote.trim(),
        author: 'You',
        authorKind: 'owner',
        anchor: pendingPin,
      });
      setPendingPin(null);
      setPinNote('');
      onCommentCreated();
    } catch (e) {
      setPinErr(e instanceof Error ? e.message : String(e));
    } finally {
      setPinSaving(false);
    }
  };

  const handleRecompileBlender = async () => {
    setCompiling(true);
    setCompileErr(null);
    try {
      const res = await compileBlenderArtifact({
        artifactId: meta.id,
        title: meta.title,
        script: bpyScript || undefined,
        lighting,
        preset: manifest?.preset || 'architectural_pavilion',
        label: 'Blender Studio recompile',
      });
      setManifest(res.manifest);
      setShowScriptDrawer(false);
      onCompiledNewVersion(res.publish.version.version);
    } catch (e) {
      setCompileErr(e instanceof Error ? e.message : String(e));
    } finally {
      setCompiling(false);
    }
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#0b0f17]">
      {/* Top 3D HUD Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#111827]/95 px-3 py-2 text-[11px] text-slate-200 backdrop-blur">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-lg border border-white/10 bg-black/30 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`cursor-pointer rounded-md px-2 py-1 font-medium ${viewMode === '3d' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'}`}
            >
              3D PBR
            </button>
            {(manifest?.previewAssetIds?.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => setViewMode('renders')}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-medium ${viewMode === 'renders' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'}`}
              >
                <ImageIcon className="h-3 w-3" />
                <span>Renders ({manifest?.previewAssetIds.length})</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-black/30 p-0.5">
            {(
              [
                { id: 'studio', icon: Sun },
                { id: 'sunset', icon: Sunset },
                { id: 'night', icon: Moon },
                { id: 'clay', icon: Layers },
              ] as const
            ).map(({ id, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setLighting(id)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 capitalize ${lighting === id ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'}`}
                title={id}
              >
                <Icon className="h-3 w-3" />
                <span className="hidden xl:inline">{id}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setWireframe((v) => !v)}
            className={`cursor-pointer rounded-lg border px-2 py-1 ${wireframe ? 'border-sky-400 bg-sky-500/20 text-sky-300' : 'border-white/10 text-slate-300 hover:bg-white/10'}`}
          >
            {t('artifacts.studio3d.wireframe')}
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            className={`cursor-pointer rounded-lg border p-1 ${showGrid ? 'border-sky-400/50 bg-sky-500/15 text-sky-300' : 'border-white/10 text-slate-400'}`}
            title="Grid"
          >
            <Grid3x3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowBbox((v) => !v)}
            className={`cursor-pointer rounded-lg border p-1 ${showBbox ? 'border-sky-400/50 bg-sky-500/15 text-sky-300' : 'border-white/10 text-slate-400'}`}
            title="Bounding Box"
          >
            <Box className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setAutoOrbit((v) => !v)}
            className={`cursor-pointer rounded-lg border p-1 ${autoOrbit ? 'border-sky-400/50 bg-sky-500/15 text-sky-300' : 'border-white/10 text-slate-400'}`}
            title="Auto-Orbit"
          >
            <Orbit className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setPinMode((v) => !v)}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 ${pinMode ? 'border-amber-400 bg-amber-500/20 text-amber-300' : 'border-white/10 text-slate-300 hover:bg-white/10'}`}
          >
            <MapPin className="h-3 w-3" />
            <span>{pinMode ? t('artifacts.studio3d.clickMesh') : t('artifacts.studio3d.addPin')}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {blenderAvailable && (
            <button
              type="button"
              onClick={() => setShowScriptDrawer((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 font-medium text-sky-300 hover:bg-sky-500/25"
            >
              <Code2 className="h-3 w-3" />
              <span>bpy</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleSaveBookmark}
            className="cursor-pointer rounded-lg border border-white/10 p-1 text-slate-300 hover:bg-white/10"
            title={t('artifacts.studio3d.saveCamera')}
          >
            <Camera className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => flyTo(allBookmarks[0].position, allBookmarks[0].target)}
            className="cursor-pointer rounded-lg border border-white/10 p-1 text-slate-300 hover:bg-white/10"
            title="Reset View"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleSnapshot}
            className="cursor-pointer rounded-lg border border-white/10 px-2 py-1 text-slate-200 hover:bg-white/10"
          >
            PNG
          </button>
          {manifest?.glbAssetId && (
            <a
              href={resolveBlobUrl(manifest.glbAssetId)}
              download={`${meta.title}.glb`}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-slate-200 hover:bg-white/10"
            >
              <Download className="h-3 w-3" />
              <span>.glb</span>
            </a>
          )}
          {manifest?.blendAssetId && (
            <a
              href={resolveBlobUrl(manifest.blendAssetId)}
              download={`${meta.title}.blend`}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-slate-200 hover:bg-white/10"
            >
              <Download className="h-3 w-3" />
              <span>.blend</span>
            </a>
          )}
        </div>
      </div>

      {/* Main 3D Canvas / Render Gallery */}
      <div className="relative min-h-0 flex-1">
        {viewMode === '3d' ? (
          <>
            <div ref={mountRef} className={`h-full w-full ${pinMode ? 'cursor-crosshair' : 'cursor-grab'}`} />
            {loading && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0b0f17]/75">
                <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
              </div>
            )}
            {loadErr && (
              <div className="absolute inset-x-4 top-4 rounded-xl border border-red-500/40 bg-red-950/90 px-3 py-2 text-xs text-red-200">
                {loadErr}
              </div>
            )}

            {/* Telemetry & Camera Bookmarks Bottom Pill */}
            <div className="pointer-events-auto absolute bottom-3 left-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-[#0f172a]/85 px-2.5 py-1.5 text-[10.5px] text-slate-300 backdrop-blur">
              <span className="inline-flex items-center gap-1 font-mono text-sky-300">
                <Boxes className="h-3 w-3" />
                {stats.meshes} meshes · {stats.triangles} tris · {stats.materials} mats
              </span>
              {manifest?.glbAssetId ? (
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300">GLB</span>
              ) : (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">Procedural</span>
              )}
              <span className="mx-1 h-3 w-px bg-white/15" />
              {allBookmarks.map((bm, i) => (
                <button
                  key={`${bm.name}-${i}`}
                  type="button"
                  onClick={() => flyTo(bm.position, bm.target)}
                  className="cursor-pointer rounded-md bg-white/5 px-1.5 py-0.5 text-slate-200 hover:bg-sky-500/30"
                >
                  {bm.name}
                </button>
              ))}
            </div>

            {/* 3D Spatial Pin Comment Composer */}
            {pendingPin && (
              <div className="absolute right-3 top-3 w-72 space-y-2 rounded-xl border border-sky-400/40 bg-[#0f172a]/95 p-3 text-xs text-slate-100 shadow-2xl backdrop-blur">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sky-300">
                    <MapPin className="mr-1 inline h-3.5 w-3.5" />
                    {pendingPin.meshName}
                  </span>
                  <button type="button" onClick={() => setPendingPin(null)} className="cursor-pointer text-slate-400 hover:text-white">
                    ×
                  </button>
                </div>
                <textarea
                  rows={2}
                  autoFocus
                  value={pinNote}
                  onChange={(e) => setPinNote(e.target.value)}
                  placeholder={t('artifacts.studio3d.pinPlaceholder')}
                  className="w-full rounded-lg border border-white/15 bg-black/40 p-2 text-xs text-white outline-none"
                />
                {pinErr && (
                  <div className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[11px] text-rose-200">
                    {pinErr}
                  </div>
                )}
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingPin(null);
                      setPinErr(null);
                    }}
                    className="cursor-pointer rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-slate-300"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={!pinNote.trim() || pinSaving}
                    onClick={() => void handleSubmitPinComment()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-sky-500 px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
                  >
                    {pinSaving && <Loader2 className="h-3 w-3 animate-spin" />}
                    <span>{t('artifacts.studio3d.pinSave')}</span>
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="grid h-full grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-2">
            {(manifest?.previewAssetIds || []).map((aid, idx) => (
              <div key={aid} className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
                <img src={resolveBlobUrl(aid)} alt={`Render ${idx + 1}`} className="w-full object-contain" />
              </div>
            ))}
          </div>
        )}

        {/* Collapsible Blender Python Live Recompile Drawer */}
        {showScriptDrawer && (
          <div className="absolute inset-x-0 bottom-0 flex h-64 flex-col border-t border-sky-400/30 bg-[#0d1321]/98 backdrop-blur">
            <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-xs text-slate-200">
              <span className="font-mono font-medium text-sky-300">build_scene.py · Blender Headless Compiler</span>
              <div className="flex items-center gap-2">
                {compileErr && <span className="max-w-xs truncate text-[11px] text-rose-400">{compileErr}</span>}
                <button
                  type="button"
                  disabled={compiling}
                  onClick={() => void handleRecompileBlender()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-sky-500 px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                >
                  {compiling ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                  <span>{compiling ? t('artifacts.modal.compiling3d') : t('artifacts.studio3d.recompile')}</span>
                </button>
              </div>
            </div>
            <textarea
              value={bpyScript}
              onChange={(e) => setBpyScript(e.target.value)}
              spellCheck={false}
              className="min-h-0 flex-1 resize-none border-0 bg-transparent p-3 font-mono text-[11.5px] leading-relaxed text-sky-100 outline-none"
            />
          </div>
        )}
      </div>
    </div>
  );
}
