/** Visual Scripting Executor
 *  Runtime execution engine for visual script graphs with debugging support.
 */

import { 
  VisualScriptGraph, 
  VisualScriptNode, 
  VisualScriptEdge, 
  VisualScriptVariable,
  VisualScriptExecutionContext,
  VisualScriptCallFrame,
  VisualScriptNodeDefinition,
  getDefaultValue,
  canConnect
} from './visualScripting';
import { VISUAL_SCRIPT_STDLIB, getNodeDefinition, validateGraph } from './visualScriptingStdlib';

export class VisualScriptExecutor {
  private context: VisualScriptExecutionContext;
  private nodeOutputs: Map<string, Map<string, any>> = new Map(); // nodeId -> portId -> value
  private onNodeExecute?: (nodeId: string, graphId: string) => void;
  private onVariableChange?: (name: string, value: any, graphId: string) => void;
  private onLog?: (message: string, level: 'info' | 'warn' | 'error') => void;
  private onAction?: (action: string, params: any) => Promise<any>;

  constructor(
    graph: VisualScriptGraph,
    options: {
      entityId?: string;
      onNodeExecute?: (nodeId: string, graphId: string) => void;
      onVariableChange?: (name: string, value: any, graphId: string) => void;
      onLog?: (message: string, level: 'info' | 'warn' | 'error') => void;
      onAction?: (action: string, params: any) => Promise<any>;
    } = {}
  ) {
    this.context = {
      graph,
      variables: new Map(),
      entityId: options.entityId,
      deltaTime: 0,
      time: 0,
      frame: 0,
      breakpoints: new Set(),
      callStack: [],
      watchVariables: new Map(),
      isStepping: false,
      stepMode: 'into',
    };

    this.onNodeExecute = options.onNodeExecute;
    this.onVariableChange = options.onVariableChange;
    this.onLog = options.onLog;
    this.onAction = options.onAction;

    // Initialize variables
    for (const variable of graph.variables) {
      this.context.variables.set(variable.name, variable.defaultValue);
    }

    // Validate graph
    const validation = validateGraph(graph);
    if (!validation.valid) {
      throw new Error(`Graph validation failed: ${validation.errors.join(', ')}`);
    }
    for (const warning of validation.warnings) {
      this.log(warning, 'warn');
    }
  }

  /** Execute one frame of the script */
  async tick(deltaTime: number): Promise<void> {
    this.context.deltaTime = deltaTime;
    this.context.time += deltaTime;
    this.context.frame++;

    // Execute all entry points
    for (const entryPointId of this.context.graph.entryPoints) {
      await this.executeNode(entryPointId, this.context.graph.id);
    }
  }

  /** Execute a single node and its connected flow */
  async executeNode(nodeId: string, graphId: string): Promise<void> {
    const graph = graphId === this.context.graph.id ? this.context.graph : this.findSubGraph(graphId);
    if (!graph) {
      this.log(`Graph ${graphId} not found`, 'error');
      return;
    }

    const node = graph.nodes.find(n => n.id === nodeId);
    if (!node) {
      this.log(`Node ${nodeId} not found in graph ${graphId}`, 'error');
      return;
    }

    // Check breakpoint
    if (this.context.breakpoints.has(nodeId) || node.isBreakpoint) {
      this.handleBreakpoint(node, graphId);
      if (this.context.isStepping) return;
    }

    // Notify debugger
    this.onNodeExecute?.(nodeId, graphId);

    // Execute node based on type
    const def = getNodeDefinition(node.type);
    if (def) {
      await this.executeStandardNode(node, graphId, def);
    } else if (node.type === 'subgraph.call') {
      await this.executeSubGraphCall(node, graphId);
    } else if (node.type === 'script.define') {
      await this.executeScriptNode(node, graphId);
    } else {
      this.log(`Unknown node type: ${node.type}`, 'warn');
    }

    // Continue flow through exec output ports
    for (const output of node.outputs) {
      if (output.type === 'exec') {
        await this.continueFlow(node.id, output.id, graphId);
      }
    }
  }

  private async executeStandardNode(node: VisualScriptNode, graphId: string, def: VisualScriptNodeDefinition): Promise<void> {
    // Gather input values
    const inputs: Record<string, any> = {};
    for (const input of node.inputs) {
      if (input.type !== 'exec') {
        inputs[input.id] = this.getInputValue(node.id, input.id);
      }
    }

    // Apply properties
    const props = { ...node.properties };

    // Execute based on node type
    switch (node.type) {
      case 'event.onTick':
        // OnTick just passes through with deltaTime
        this.setOutput(node.id, 'deltaTime', this.context.deltaTime);
        break;

      case 'event.onStart':
        // OnStart just fires once - handled by entry point
        break;

      case 'event.onKeyPress':
        // In real implementation, would check input system
        this.setOutput(node.id, 'key', props.key || 'Space');
        break;

      case 'flow.branch': {
        const condition = inputs.condition ?? false;
        this.setOutput(node.id, 'exec', condition ? 'true' : 'false');
        break;
      }

      case 'flow.sequence': {
        // Sequence just passes through to all outputs in order
        const count = props.count ?? 3;
        for (let i = 0; i < count; i++) {
          this.setOutput(node.id, `then${i}`, 'exec');
        }
        break;
      }

      case 'flow.loop': {
        const count = Math.max(0, Math.min(100, Math.floor(inputs.count ?? props.count ?? 1)));
        for (let i = 0; i < count; i++) {
          this.setOutput(node.id, 'index', i);
          await this.continueFlow(node.id, 'body', graphId);
        }
        this.setOutput(node.id, 'completed', 'exec');
        break;
      }

      case 'flow.wait': {
        const waitSec = Math.max(0, Math.min(5, Number(inputs.time ?? props.time ?? 0.1)));
        if (waitSec > 0) {
          await new Promise((res) => setTimeout(res, Math.round(waitSec * 1000)));
        }
        this.setOutput(node.id, 'exec', 'exec');
        break;
      }

      case 'data.getVariable': {
        const varName = props.variableName;
        if (varName) {
          const value = this.context.variables.get(varName) ?? getDefaultValue('any');
          this.setOutput(node.id, 'value', value);
        }
        break;
      }

      case 'data.setVariable': {
        const varName = props.variableName;
        if (varName) {
          const value = inputs.value;
          this.context.variables.set(varName, value);
          this.onVariableChange?.(varName, value, this.context.graph.id);
        }
        this.setOutput(node.id, 'exec', 'exec');
        break;
      }

      case 'data.math': {
        const a = inputs.a ?? 0;
        const b = inputs.b ?? 0;
        let result = 0;
        switch (props.operation) {
          case 'add': result = a + b; break;
          case 'subtract': result = a - b; break;
          case 'multiply': result = a * b; break;
          case 'divide': result = b !== 0 ? a / b : 0; break;
          case 'mod': result = a % b; break;
          case 'pow': result = Math.pow(a, b); break;
          case 'min': result = Math.min(a, b); break;
          case 'max': result = Math.max(a, b); break;
        }
        this.setOutput(node.id, 'result', result);
        break;
      }

      case 'data.vector': {
        const a = inputs.a ?? [0, 0, 0];
        const b = inputs.b ?? [0, 0, 0];
        let result: [number, number, number] = [0, 0, 0];
        switch (props.operation) {
          case 'add': result = [a[0]+b[0], a[1]+b[1], a[2]+b[2]]; break;
          case 'subtract': result = [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; break;
          case 'dot': result = [a[0]*b[0] + a[1]*b[1] + a[2]*b[2], 0, 0]; break;
          case 'cross': result = [
            a[1]*b[2] - a[2]*b[1],
            a[2]*b[0] - a[0]*b[2],
            a[0]*b[1] - a[1]*b[0]
          ]; break;
          case 'lerp': {
            const t = Math.max(0, Math.min(1, inputs.t ?? 0.5));
            result = [
              a[0] + (b[0]-a[0])*t,
              a[1] + (b[1]-a[1])*t,
              a[2] + (b[2]-a[2])*t
            ]; break;
          }
          case 'normalize': {
            const len = Math.sqrt(a[0]*a[0] + a[1]*a[1] + a[2]*a[2]);
            result = len > 0 ? [a[0]/len, a[1]/len, a[2]/len] : [0,0,0]; break;
          }
          case 'length': {
            const len = Math.sqrt(a[0]*a[0] + a[1]*a[1] + a[2]*a[2]);
            result = [len, 0, 0]; break;
          }
        }
        this.setOutput(node.id, 'result', result);
        break;
      }

      case 'data.random': {
        let result: any;
        const min = inputs.min ?? 0;
        const max = inputs.max ?? 1;
        switch (props.type) {
          case 'float': result = min + Math.random() * (max - min); break;
          case 'int': result = Math.floor(min + Math.random() * (max - min + 1)); break;
          case 'bool': result = Math.random() < 0.5; break;
          case 'vector3': {
            // Random point in unit sphere
            const u = Math.random();
            const v = Math.random();
            const theta = 2 * Math.PI * u;
            const phi = Math.acos(2 * v - 1);
            const r = Math.cbrt(Math.random());
            result = [
              r * Math.sin(phi) * Math.cos(theta),
              r * Math.sin(phi) * Math.sin(theta),
              r * Math.cos(phi)
            ];
            break;
          }
        }
        this.setOutput(node.id, 'result', result);
        break;
      }

      case 'data.compare': {
        const a = inputs.a;
        const b = inputs.b;
        let result = false;
        switch (props.operation) {
          case 'equal': result = a === b; break;
          case 'notEqual': result = a !== b; break;
          case 'greater': result = a > b; break;
          case 'less': result = a < b; break;
          case 'greaterEqual': result = a >= b; break;
          case 'lessEqual': result = a <= b; break;
        }
        this.setOutput(node.id, 'result', result);
        break;
      }

      case 'action.spawn': {
        // In real impl, would call engine spawn
        this.log(`Spawn: ${inputs.prefab} at ${inputs.position}`, 'info');
        this.setOutput(node.id, 'entity', `entity_${Date.now()}`);
        this.setOutput(node.id, 'exec', 'exec');
        break;
      }

      case 'action.move': {
        this.log(`Move ${inputs.entity} to ${inputs.target} at speed ${inputs.speed}`, 'info');
        this.setOutput(node.id, 'exec', 'exec');
        this.setOutput(node.id, 'arrived', 'exec');
        break;
      }

      case 'action.sound': {
        this.log(`Play sound: ${inputs.sound} vol=${inputs.volume} pitch=${inputs.pitch}`, 'info');
        this.setOutput(node.id, 'exec', 'exec');
        break;
      }

      case 'action.particle': {
        this.log(`Spawn particles: ${inputs.effect} at ${inputs.position}`, 'info');
        this.setOutput(node.id, 'exec', 'exec');
        break;
      }

      case 'action.log': {
        this.log(props.message, props.level);
        this.setOutput(node.id, 'exec', 'exec');
        break;
      }

      default:
        this.log(`Node type ${node.type} not fully implemented`, 'warn');
    }
  }

  private async executeSubGraphCall(node: VisualScriptNode, graphId: string): Promise<void> {
    const subGraphId = node.properties.subGraphId;
    if (!subGraphId) {
      this.log('Sub-graph call: no subGraphId specified', 'warn');
      this.setOutput(node.id, 'exec', 'exec');
      return;
    }

    const subGraph = this.findSubGraph(subGraphId);
    if (!subGraph) {
      this.log(`Sub-graph ${subGraphId} not found`, 'error');
      this.setOutput(node.id, 'exec', 'exec');
      return;
    }

    // Execute sub-graph entry points
    for (const entryPointId of subGraph.entryPoints) {
      await this.executeNode(entryPointId, subGraphId);
    }

    this.setOutput(node.id, 'exec', 'exec');
  }

  private async executeScriptNode(node: VisualScriptNode, graphId: string): Promise<void> {
    // In a real implementation, this would use a sandboxed JS engine
    // For now, just log and pass through
    this.log(`Script function: ${node.properties.functionName}`, 'info');
    this.setOutput(node.id, 'exec', 'exec');
  }

  private async continueFlow(fromNodeId: string, fromPortId: string, graphId: string): Promise<void> {
    const graph = graphId === this.context.graph.id ? this.context.graph : this.findSubGraph(graphId);
    if (!graph) return;

    // Find edges from this output
    for (const edge of graph.edges) {
      if (edge.fromNodeId === fromNodeId && edge.fromPortId === fromPortId) {
        // Pass value if not exec
        const fromNode = graph.nodes.find(n => n.id === fromNodeId);
        if (fromNode) {
          const fromPort = fromNode.outputs.find(p => p.id === fromPortId);
          const toNode = graph.nodes.find(n => n.id === edge.toNodeId);
          if (toNode) {
            const toPort = toNode.inputs.find(p => p.id === edge.toPortId);
            if (fromPort && toPort && fromPort.type !== 'exec') {
              const value = this.getOutput(fromNodeId, fromPortId);
              this.setInput(edge.toNodeId, edge.toPortId, value);
            }
          }
        }

        // Execute target node if it's an exec connection
        const toNode = graph.nodes.find(n => n.id === edge.toNodeId);
        if (toNode) {
          const toPort = toNode.inputs.find(p => p.id === edge.toPortId);
          if (toPort && toPort.type === 'exec') {
            await this.executeNode(edge.toNodeId, graphId);
          }
        }
      }
    }
  }

  private findSubGraph(id: string): VisualScriptGraph | undefined {
    if (id === this.context.graph.id) return this.context.graph;
    for (const sub of this.context.graph.subGraphs) {
      if (sub.id === id) return sub;
      const found = this.findSubGraphRecursive(sub, id);
      if (found) return found;
    }
    return undefined;
  }

  private findSubGraphRecursive(graph: VisualScriptGraph, id: string): VisualScriptGraph | undefined {
    if (graph.id === id) return graph;
    for (const sub of graph.subGraphs) {
      const found = this.findSubGraphRecursive(sub, id);
      if (found) return found;
    }
    return undefined;
  }

  // Input/Output value management
  private getInputValue(nodeId: string, portId: string): any {
    const nodeOutputs = this.nodeOutputs.get(nodeId);
    if (nodeOutputs) {
      return nodeOutputs.get(portId);
    }
    return undefined;
  }

  private getOutput(nodeId: string, portId: string): any {
    return this.getInputValue(nodeId, portId);
  }

  private setOutput(nodeId: string, portId: string, value: any): void {
    if (!this.nodeOutputs.has(nodeId)) {
      this.nodeOutputs.set(nodeId, new Map());
    }
    this.nodeOutputs.get(nodeId)!.set(portId, value);
  }

  private setInput(nodeId: string, portId: string, value: any): void {
    this.setOutput(nodeId, portId, value);
  }

  // Debugging API
  setBreakpoint(nodeId: string, enabled: boolean): void {
    if (enabled) {
      this.context.breakpoints.add(nodeId);
    } else {
      this.context.breakpoints.delete(nodeId);
    }
  }

  stepInto(): void {
    this.context.isStepping = true;
    this.context.stepMode = 'into';
  }

  stepOver(): void {
    this.context.isStepping = true;
    this.context.stepMode = 'over';
  }

  stepOut(): void {
    this.context.isStepping = true;
    this.context.stepMode = 'out';
  }

  continue(): void {
    this.context.isStepping = false;
  }

  addWatch(variableName: string): void {
    const value = this.context.variables.get(variableName);
    this.context.watchVariables.set(variableName, value);
  }

  removeWatch(variableName: string): void {
    this.context.watchVariables.delete(variableName);
  }

  getWatches(): Map<string, any> {
    // Update watch values
    for (const [name] of this.context.watchVariables) {
      this.context.watchVariables.set(name, this.context.variables.get(name));
    }
    return this.context.watchVariables;
  }

  getVariable(name: string): any {
    return this.context.variables.get(name);
  }

  setVariable(name: string, value: any): void {
    this.context.variables.set(name, value);
    this.onVariableChange?.(name, value, this.context.graph.id);
  }

  // Logging
  private log(message: string, level: 'info' | 'warn' | 'error' = 'info'): void {
    this.onLog?.(`[VisualScript] ${message}`, level);
  }

  // Get current execution state for debugger UI
  getExecutionState(): {
    currentNode?: string;
    callStack: VisualScriptCallFrame[];
    variables: Map<string, any>;
    watches: Map<string, any>;
    isPaused: boolean;
  } {
    return {
      currentNode: this.context.callStack[0]?.nodeId,
      callStack: [...this.context.callStack],
      variables: new Map(this.context.variables),
      watches: this.getWatches(),
      isPaused: this.context.isStepping,
    };
  }

  private handleBreakpoint(node: VisualScriptNode, graphId: string): void {
    this.context.isStepping = true;
    this.log(`Breakpoint hit: ${node.name} (${node.id})`, 'info');
    // In a real debugger, this would pause execution and wait for user input
  }
}

/** Create a visual script executor from a graph */
export function createExecutor(
  graph: VisualScriptGraph,
  options: {
    entityId?: string;
    onNodeExecute?: (nodeId: string, graphId: string) => void;
    onVariableChange?: (name: string, value: any, graphId: string) => void;
    onLog?: (message: string, level: 'info' | 'warn' | 'error') => void;
    onAction?: (action: string, params: any) => Promise<any>;
  } = {}
): VisualScriptExecutor {
  return new VisualScriptExecutor(graph, options);
}