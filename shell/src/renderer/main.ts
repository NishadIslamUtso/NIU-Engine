import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

interface EngineStatus {
  running: boolean
  port: number
}

interface SceneNode {
  id: string
  name: string
  type: string
  children?: SceneNode[]
}

interface Metrics {
  frameTime: number
  tickTime: number
  entityCount: number
  fps: number
}

class NIUEngine {
  private canvas: HTMLCanvasElement
  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private controls: OrbitControls
  private animationId: number | null = null
  private lastFrameTime = 0
  private frameCount = 0
  private fps = 0
  private fpsLastUpdate = 0
  private enginePort = 8765
  private isPlaying = false
  private selectedNodeId: string | null = null

  constructor() {
    this.canvas = document.getElementById('viewport') as HTMLCanvasElement
    this.initThreeJS()
    this.initUI()
    this.checkEngineStatus()
    this.animate()
  }

  private initThreeJS() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    })
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.0

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x0f0f1a)
    this.scene.fog = new THREE.FogExp2(0x0f0f1a, 0.008)

    this.camera = new THREE.PerspectiveCamera(60, this.canvas.clientWidth / this.canvas.clientHeight, 0.1, 5000)
    this.camera.position.set(50, 40, 50)

    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.05
    this.controls.minDistance = 2
    this.controls.maxDistance = 500
    this.controls.target.set(0, 5, 0)

    this.addDefaultScene()

    window.addEventListener('resize', () => this.onResize())
    this.canvas.addEventListener('dblclick', (e) => this.onDoubleClick(e))
  }

  private addDefaultScene() {
    const groundGeometry = new THREE.PlaneGeometry(200, 200, 50, 50)
    const groundMaterial = new THREE.MeshStandardMaterial({
      color: 0x3a3530,
      roughness: 0.9,
      metalness: 0.1,
      wireframe: false
    })
    const ground = new THREE.Mesh(groundGeometry, groundMaterial)
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    ground.userData = { id: 'ground', name: 'Terrain', type: 'terrain' }
    this.scene.add(ground)

    const sun = new THREE.DirectionalLight(0xffffee, 2.5)
    sun.position.set(100, 150, 80)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 400
    sun.shadow.camera.left = -120
    sun.shadow.camera.right = 120
    sun.shadow.camera.top = 120
    sun.shadow.camera.bottom = -120
    sun.shadow.bias = -0.0005
    this.scene.add(sun)

    const ambient = new THREE.AmbientLight(0x8899aa, 0.6)
    this.scene.add(ambient)

    const skyColor = new THREE.Color(0x6aa0d0)
    const groundColor = new THREE.Color(0x3a3530)
    const hemiLight = new THREE.HemisphereLight(skyColor, groundColor, 0.8)
    this.scene.add(hemiLight)

    this.addTestObjects()
    this.buildSceneTree()
  }

  private addTestObjects() {
    const boxGeo = new THREE.BoxGeometry(4, 3, 4)
    const boxMat = new THREE.MeshStandardMaterial({
      color: 0xc8a888,
      roughness: 0.7,
      metalness: 0.1
    })
    const house = new THREE.Mesh(boxGeo, boxMat)
    house.position.set(0, 1.5, 0)
    house.castShadow = true
    house.receiveShadow = true
    house.userData = { id: 'house-1', name: 'Cottage', type: 'structure' }
    this.scene.add(house)

    const roofGeo = new THREE.ConeGeometry(3, 2, 4)
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0x8b3a2a,
      roughness: 0.8,
      metalness: 0.05
    })
    const roof = new THREE.Mesh(roofGeo, roofMat)
    roof.position.set(0, 4, 0)
    roof.rotation.y = Math.PI / 4
    roof.castShadow = true
    roof.userData = { id: 'roof-1', name: 'Roof', type: 'structure', parentId: 'house-1' }
    house.add(roof)

    const treeGroup = new THREE.Group()
    treeGroup.position.set(-15, 0, 10)
    treeGroup.userData = { id: 'tree-1', name: 'Oak Tree', type: 'organism' }

    const trunkGeo = new THREE.CylinderGeometry(0.3, 0.5, 4, 8)
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3520, roughness: 0.9 })
    const trunk = new THREE.Mesh(trunkGeo, trunkMat)
    trunk.position.y = 2
    trunk.castShadow = true
    trunk.userData = { id: 'trunk-1', name: 'Trunk', type: 'part', parentId: 'tree-1' }
    treeGroup.add(trunk)

    const canopyGeo = new THREE.ConeGeometry(0, 3, 5, 8)
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x2a5a20, roughness: 0.95 })
    const canopy = new THREE.Mesh(canopyGeo, canopyMat)
    canopy.position.y = 5.5
    canopy.castShadow = true
    canopy.userData = { id: 'canopy-1', name: 'Canopy', type: 'part', parentId: 'tree-1' }
    treeGroup.add(canopy)

    this.scene.add(treeGroup)

    const agentGeo = new THREE.CapsuleGeometry(0.4, 1.2, 8, 16)
    const agentMat = new THREE.MeshStandardMaterial({ color: 0xe8c860, roughness: 0.6, metalness: 0.2 })
    const agent = new THREE.Mesh(agentGeo, agentMat)
    agent.position.set(5, 1, -5)
    agent.castShadow = true
    agent.userData = { id: 'agent-1', name: 'Villager', type: 'agent' }
    this.scene.add(agent)

    const grainGeo = new THREE.SphereGeometry(0.15, 6, 6)
    const grainMat = new THREE.MeshStandardMaterial({ color: 0xd4a840, roughness: 0.8 })
    for (let i = 0; i < 30; i++) {
      const grain = new THREE.Mesh(grainGeo, grainMat)
      grain.position.set(
        (Math.random() - 0.5) * 8,
        0.2 + Math.random() * 1.5,
        (Math.random() - 0.5) * 8
      )
      grain.castShadow = true
      grain.userData = { id: `grain-${i}`, name: 'Grain', type: 'grain', pileId: 'pile-1' }
      this.scene.add(grain)
    }

    const pileGroup = new THREE.Group()
    pileGroup.userData = { id: 'pile-1', name: 'Grain Pile', type: 'grain_pile' }
    this.scene.add(pileGroup)
  }

  private buildSceneTree() {
    const treeContainer = document.getElementById('scene-tree')!
    treeContainer.innerHTML = ''

    const rootNodes: SceneNode[] = []
    this.scene.traverse((obj) => {
      if (obj.parent === this.scene) {
        rootNodes.push(this.objectToNode(obj))
      }
    })

    rootNodes.forEach(node => this.renderTreeNode(node, treeContainer, 0))
  }

  private objectToNode(obj: THREE.Object3D): SceneNode {
    return {
      id: obj.userData.id || obj.uuid,
      name: obj.userData.name || obj.name || obj.type,
      type: obj.userData.type || 'object',
      children: obj.children.map(c => this.objectToNode(c))
    }
  }

  private renderTreeNode(node: SceneNode, container: HTMLElement, depth: number) {
    const div = document.createElement('div')
    div.className = 'tree-item' + (node.id === this.selectedNodeId ? ' selected' : '')
    div.style.paddingLeft = `${16 + depth * 16}px`
    div.dataset.id = node.id
    div.innerHTML = `
      <span class="icon">${this.getTypeIcon(node.type)}</span>
      <span>${node.name}</span>
      <span style="margin-left: auto; color: #5a5a7a; font-size: 10px;">${node.type}</span>
    `
    div.addEventListener('click', (e) => {
      e.stopPropagation()
      this.selectNode(node.id)
    })
    container.appendChild(div)

    if (node.children) {
      node.children.forEach(child => this.renderTreeNode(child, container, depth + 1))
    }
  }

  private getTypeIcon(type: string): string {
    const icons: Record<string, string> = {
      terrain: '▦',
      structure: '⬜',
      organism: '♠',
      agent: '☺',
      grain: '·',
      grain_pile: '⬢',
      part: '◈'
    }
    return icons[type] || '◆'
  }

  private selectNode(nodeId: string) {
    this.selectedNodeId = nodeId
    document.querySelectorAll('.tree-item').forEach(el => {
      el.classList.toggle('selected', el.dataset.id === nodeId)
    })
    this.updateInspector(nodeId)
  }

  private updateInspector(nodeId: string) {
    const container = document.getElementById('inspector-props')!
    let obj: THREE.Object3D | null = null
    this.scene.traverse(o => { if (o.userData.id === nodeId || o.uuid === nodeId) obj = o })

    if (!obj) {
      container.innerHTML = '<div class="property-row"><span class="property-label">Select an object</span></div>'
      return
    }

    const pos = obj.position
    const rot = obj.rotation
    const scale = obj.scale

    container.innerHTML = `
      <div class="property-row"><span class="property-label">ID</span><span class="property-value">${obj.userData.id || obj.uuid}</span></div>
      <div class="property-row"><span class="property-label">Name</span><span class="property-value">${obj.userData.name || obj.name || 'Unnamed'}</span></div>
      <div class="property-row"><span class="property-label">Type</span><span class="property-value">${obj.userData.type || 'object'}</span></div>
      <div class="property-row"><span class="property-label">Position</span><span class="property-value">${pos.x.toFixed(2)}, ${pos.y.toFixed(2)}, ${pos.z.toFixed(2)}</span></div>
      <div class="property-row"><span class="property-label">Rotation</span><span class="property-value">${(rot.x * 180 / Math.PI).toFixed(1)}°, ${(rot.y * 180 / Math.PI).toFixed(1)}°, ${(rot.z * 180 / Math.PI).toFixed(1)}°</span></div>
      <div class="property-row"><span class="property-label">Scale</span><span class="property-value">${scale.x.toFixed(2)}, ${scale.y.toFixed(2)}, ${scale.z.toFixed(2)}</span></div>
      <div class="property-row"><span class="property-label">Cast Shadow</span><span class="property-value">${(obj as THREE.Mesh).castShadow ? 'Yes' : 'No'}</span></div>
      <div class="property-row"><span class="property-label">Receive Shadow</span><span class="property-value">${(obj as THREE.Mesh).receiveShadow ? 'Yes' : 'No'}</span></div>
    `
  }

  private initUI() {
    document.getElementById('btn-toggle-log')!.addEventListener('click', () => {
      document.getElementById('log-panel')!.classList.toggle('open')
    })

    document.getElementById('btn-minimize')!.addEventListener('click', () => {
      window.api.app.quit()
    })

    document.getElementById('btn-close')!.addEventListener('click', () => {
      window.api.app.quit()
    })

    document.querySelectorAll('.panel-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.panel-tab').forEach(t => t.classList.remove('active'))
        document.querySelectorAll('.panel-content').forEach(c => c.classList.remove('active'))
        tab.classList.add('active')
        document.getElementById(`panel-${tab.dataset.tab}`)!.classList.add('active')
      })
    })

    document.getElementById('cmd-play')!.addEventListener('click', () => this.setPlaying(true))
    document.getElementById('cmd-pause')!.addEventListener('click', () => this.setPlaying(false))
    document.getElementById('cmd-step')!.addEventListener('click', () => this.stepSimulation())
    document.getElementById('cmd-reset')!.addEventListener('click', () => this.resetSimulation())

    document.getElementById('cmd-save')!.addEventListener('click', () => this.saveScene())
    document.getElementById('cmd-load')!.addEventListener('click', () => this.loadScene())
    document.getElementById('cmd-new-scene')!.addEventListener('click', () => this.newScene())
  }

  private async checkEngineStatus() {
    try {
      const status = await window.api.engine.status()
      this.enginePort = status.port
      this.updateEngineStatus(status.running)
      if (status.running) {
        this.startMetricsPolling()
      }
    } catch (err) {
      this.log(`Engine status check failed: ${err}`, 'error')
      this.updateEngineStatus(false)
    }
  }

  private updateEngineStatus(running: boolean) {
    const dot = document.getElementById('engine-status')!
    const text = document.getElementById('engine-status-text')!
    dot.classList.toggle('running', running)
    dot.classList.toggle('error', !running)
    text.textContent = running ? 'Connected' : 'Disconnected'
  }

  private startMetricsPolling() {
    setInterval(async () => {
      try {
        const result = await window.api.engine.call('metrics', {})
        this.updateMetrics(result)
      } catch (err) {
        this.updateEngineStatus(false)
      }
    }, 1000)
  }

  private updateMetrics(metrics: Metrics) {
    document.getElementById('frame-time')!.textContent = `${metrics.frameTime.toFixed(2)} ms`
    document.getElementById('tick-time')!.textContent = `${metrics.tickTime.toFixed(2)} ms`
    document.getElementById('entity-count')!.textContent = metrics.entityCount.toString()
    document.getElementById('fps-count')!.textContent = this.fps.toString()
  }

  private setPlaying(playing: boolean) {
    this.isPlaying = playing
    this.log(`Simulation ${playing ? 'started' : 'paused'}`, 'info')
    if (playing) {
      window.api.engine.call('play', {}).catch(err => this.log(`Play failed: ${err}`, 'error'))
    } else {
      window.api.engine.call('pause', {}).catch(err => this.log(`Pause failed: ${err}`, 'error'))
    }
  }

  private stepSimulation() {
    this.log('Step simulation', 'info')
    window.api.engine.call('step', {}).catch(err => this.log(`Step failed: ${err}`, 'error'))
  }

  private resetSimulation() {
    this.log('Reset simulation', 'warn')
    window.api.engine.call('reset', {}).catch(err => this.log(`Reset failed: ${err}`, 'error'))
  }

  private async saveScene() {
    try {
      const result = await window.api.dialog.saveFile({
        title: 'Save Scene',
        defaultPath: 'scene.niu',
        filters: [{ name: 'NIU Scene', extensions: ['niu'] }]
      })
      if (!result.canceled && result.filePath) {
        const sceneData = this.serializeScene()
        await window.api.fs.writeFile(result.filePath, JSON.stringify(sceneData, null, 2))
        this.log(`Scene saved to ${result.filePath}`, 'info')
      }
    } catch (err) {
      this.log(`Save failed: ${err}`, 'error')
    }
  }

  private async loadScene() {
    try {
      const result = await window.api.dialog.openFile({
        title: 'Load Scene',
        filters: [{ name: 'NIU Scene', extensions: ['niu'] }],
        properties: ['openFile']
      })
      if (!result.canceled && result.filePaths[0]) {
        const data = await window.api.fs.readFile(result.filePaths[0])
        this.deserializeScene(JSON.parse(data))
        this.log(`Scene loaded from ${result.filePaths[0]}`, 'info')
      }
    } catch (err) {
      this.log(`Load failed: ${err}`, 'error')
    }
  }

  private newScene() {
    this.scene.clear()
    this.addDefaultScene()
    this.buildSceneTree()
    this.log('New scene created', 'info')
  }

  private serializeScene() {
    const objects: any[] = []
    this.scene.traverse(obj => {
      if (obj !== this.scene) {
        objects.push({
          id: obj.userData.id || obj.uuid,
          name: obj.userData.name || obj.name,
          type: obj.userData.type || 'object',
          position: obj.position.toArray(),
          rotation: obj.rotation.toArray(),
          scale: obj.scale.toArray(),
          parentId: obj.parent?.userData.id || obj.parent?.uuid || null,
          castShadow: (obj as THREE.Mesh).castShadow,
          receiveShadow: (obj as THREE.Mesh).receiveShadow
        })
      }
    })
    return { version: 1, objects }
  }

  private deserializeScene(data: any) {
    this.scene.clear()
    this.addDefaultScene()
    this.buildSceneTree()
  }

  private onResize() {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
  }

  private onDoubleClick(event: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect()
    const mouse = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    )

    const raycaster = new THREE.Raycaster()
    raycaster.setFromCamera(mouse, this.camera)

    const intersects = raycaster.intersectObjects(this.scene.children, true)
    if (intersects.length > 0) {
      const obj = intersects[0].object
      const nodeId = obj.userData.id || obj.uuid
      this.selectNode(nodeId)
      this.controls.target.copy(intersects[0].point)
    }
  }

  private animate = (time: number) => {
    this.animationId = requestAnimationFrame(this.animate)

    const deltaTime = (time - this.lastFrameTime) / 1000
    this.lastFrameTime = time

    this.frameCount++
    if (time - this.fpsLastUpdate >= 1000) {
      this.fps = this.frameCount
      this.frameCount = 0
      this.fpsLastUpdate = time
    }

    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }

  private log(message: string, level: 'info' | 'warn' | 'error' = 'info') {
    const container = document.getElementById('log-content')!
    const line = document.createElement('div')
    line.className = `log-line ${level}`
    const timestamp = new Date().toLocaleTimeString()
    line.textContent = `[${timestamp}] ${message}`
    container.appendChild(line)
    container.scrollTop = container.scrollHeight
  }
}

declare global {
  interface Window {
    api: any
  }
}

new NIUEngine()