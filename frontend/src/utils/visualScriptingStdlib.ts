// @ts-nocheck
/** Visual Scripting Executor
 *  Executes visual script graphs with debugging support.
 */

import { 
  VisualScriptGraph, 
  VisualScriptNode, 
  VisualScriptEdge, 
  VisualScriptVariable,
  VisualScriptExecutionContext,
  VisualScriptCallFrame,
  VisualScriptNodeDefinition,
  VisualScriptPortType,
  getDefaultValue,
  canConnect
} from './visualScripting';

/** Standard library of node definitions */
export const VISUAL_SCRIPT_STDLIB: VisualScriptNodeDefinition[] = [
  // EVENT NODES
  {
    type: 'event.onTick',
    name: 'On Tick',
    category: 'event',
    description: 'Fires every frame with delta time',
    inputs: [],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'deltaTime', name: 'Delta Time', type: 'float' },
    ],
    properties: [],
    color: '#FF6B6B',
  },
  {
    type: 'event.onStart',
    name: 'On Start',
    category: 'event',
    description: 'Fires once when the script starts',
    inputs: [],
    outputs: [{ id: 'exec', name: '', type: 'exec' }],
    properties: [],
    color: '#FF6B6B',
  },
  {
    type: 'event.onKeyPress',
    name: 'On Key Press',
    category: 'event',
    description: 'Fires when a key is pressed',
    inputs: [],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'key', name: 'Key', type: 'string' },
    ],
    properties: [
      { name: 'key', type: 'string', defaultValue: 'Space', description: 'Key to listen for' },
    ],
    color: '#FF6B6B',
  },

  // FLOW NODES
  {
    type: 'flow.branch',
    name: 'Branch',
    category: 'flow',
    description: 'Conditional execution based on boolean condition',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'condition', name: 'Condition', type: 'bool' },
    ],
    outputs: [
      { id: 'true', name: 'True', type: 'exec' },
      { id: 'false', name: 'False', type: 'exec' },
    ],
    properties: [],
    color: '#4ECDC4',
  },
  {
    type: 'flow.sequence',
    name: 'Sequence',
    category: 'flow',
    description: 'Execute multiple actions in sequence',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    outputs: [
      { id: 'then0', name: 'Then 0', type: 'exec' },
      { id: 'then1', name: 'Then 1', type: 'exec' },
      { id: 'then2', name: 'Then 2', type: 'exec' },
    ],
    properties: [
      { name: 'count', type: 'int', defaultValue: 3, min: 2, max: 10, description: 'Number of output sequence pins' },
    ],
    color: '#4ECDC4',
  },
  {
    type: 'flow.loop',
    name: 'Loop',
    category: 'flow',
    description: 'Execute body multiple times',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'count', name: 'Count', type: 'int', defaultValue: 10 },
    ],
    outputs: [
      { id: 'body', name: 'Loop Body', type: 'exec' },
      { id: 'completed', name: 'Completed', type: 'exec' },
      { id: 'index', name: 'Index', type: 'int' },
    ],
    properties: [],
    color: '#4ECDC4',
  },
  {
    type: 'flow.wait',
    name: 'Wait',
    category: 'flow',
    description: 'Wait for specified time then continue',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'time', name: 'Time (s)', type: 'float', defaultValue: 1.0 },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    properties: [],
    color: '#4ECDC4',
  },

  // DATA NODES
  {
    type: 'data.getVariable',
    name: 'Get Variable',
    category: 'data',
    description: 'Read a variable value',
    inputs: [],
    outputs: [
      { id: 'value', name: 'Value', type: 'any' },
    ],
    properties: [
      { name: 'variableName', type: 'string', defaultValue: '', description: 'Name of variable to read' },
    ],
    color: '#45B7D1',
  },
  {
    type: 'data.setVariable',
    name: 'Set Variable',
    category: 'data',
    description: 'Write a variable value',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'value', name: 'Value', type: 'any' },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    properties: [
      { name: 'variableName', type: 'string', defaultValue: '', description: 'Name of variable to write' },
    ],
    color: '#45B7D1',
  },
  {
    type: 'data.math',
    name: 'Math',
    category: 'data',
    description: 'Mathematical operation on two numbers',
    inputs: [
      { id: 'a', name: 'A', type: 'float', defaultValue: 0 },
      { id: 'b', name: 'B', type: 'float', defaultValue: 0 },
    ],
    outputs: [
      { id: 'result', name: 'Result', type: 'float' },
    ],
    properties: [
      { name: 'operation', type: 'string', defaultValue: 'add', options: [
        { value: 'add', label: 'Add (+)' },
        { value: 'subtract', label: 'Subtract (-)' },
        { value: 'multiply', label: 'Multiply (*)' },
        { value: 'divide', label: 'Divide (/)', },
        { value: 'mod', label: 'Modulo (%)' },
        { value: 'pow', label: 'Power (^)' },
        { value: 'min', label: 'Min' },
        { value: 'max', label: 'Max' },
      ], description: 'Mathematical operation' },
    ],
    color: '#45B7D1',
  },
  {
    type: 'data.vector',
    name: 'Vector Math',
    category: 'data',
    description: 'Vector operations',
    inputs: [
      { id: 'a', name: 'A', type: 'vector3', defaultValue: [0, 0, 0] },
      { id: 'b', name: 'B', type: 'vector3', defaultValue: [0, 0, 0] },
    ],
    outputs: [
      { id: 'result', name: 'Result', type: 'vector3' },
    ],
    properties: [
      { name: 'operation', type: 'string', defaultValue: 'add', options: [
        { value: 'add', label: 'Add' },
        { value: 'subtract', label: 'Subtract' },
        { value: 'dot', label: 'Dot Product' },
        { value: 'cross', label: 'Cross Product' },
        { value: 'lerp', label: 'Lerp' },
        { value: 'normalize', label: 'Normalize A' },
        { value: 'length', label: 'Length of A' },
      ], description: 'Vector operation' },
    ],
    color: '#FFA07A',
  },
  {
    type: 'data.random',
    name: 'Random',
    category: 'data',
    description: 'Generate random value',
    inputs: [
      { id: 'min', name: 'Min', type: 'float', defaultValue: 0 },
      { id: 'max', name: 'Max', type: 'float', defaultValue: 1 },
    ],
    outputs: [
      { id: 'result', name: 'Result', type: 'float' },
    ],
    properties: [
      { name: 'type', type: 'string', defaultValue: 'float', options: [
        { value: 'float', label: 'Float' },
        { value: 'int', label: 'Integer' },
        { value: 'vector3', label: 'Vector3 (in sphere)' },
        { value: 'bool', label: 'Boolean' },
      ]},
    ],
    color: '#45B7D1',
  },
  {
    type: 'data.compare',
    name: 'Compare',
    category: 'data',
    description: 'Compare two values',
    inputs: [
      { id: 'a', name: 'A', type: 'any' },
      { id: 'b', name: 'B', type: 'any' },
    ],
    outputs: [
      { id: 'result', name: 'Result', type: 'bool' },
    ],
    properties: [
      { name: 'operation', type: 'string', defaultValue: 'equal', options: [
        { value: 'equal', label: 'Equal (==)' },
        { value: 'notEqual', label: 'Not Equal (!=)' },
        { value: 'greater', label: 'Greater (>)' },
        { value: 'less', label: 'Less (<)' },
        { value: 'greaterEqual', label: 'Greater/Equal (>=)' },
        { value: 'lessEqual', label: 'Less/Equal (<=)' },
      ]},
    ],
    color: '#4ECDC4',
  },

  // ACTION NODES
  {
    type: 'action.spawn',
    name: 'Spawn Entity',
    category: 'action',
    description: 'Spawn an entity from a prefab',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'prefab', name: 'Prefab', type: 'asset' },
      { id: 'position', name: 'Position', type: 'vector3', defaultValue: [0, 0, 0] },
      { id: 'rotation', name: 'Rotation', type: 'vector3', defaultValue: [0, 0, 0] },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'entity', name: 'Entity', type: 'entity' },
    ],
    properties: [],
    color: '#FF8C69',
  },
  {
    type: 'action.move',
    name: 'Move Entity',
    category: 'action',
    description: 'Move an entity to a target position',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'entity', name: 'Entity', type: 'entity' },
      { id: 'target', name: 'Target Position', type: 'vector3' },
      { id: 'speed', name: 'Speed', type: 'float', defaultValue: 5 },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'arrived', name: 'Arrived', type: 'exec' },
    ],
    properties: [],
    color: '#FF8C69',
  },
  {
    type: 'action.sound',
    name: 'Play Sound',
    category: 'action',
    description: 'Play a sound effect',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'sound', name: 'Sound', type: 'asset' },
      { id: 'volume', name: 'Volume', type: 'float', defaultValue: 1 },
      { id: 'pitch', name: 'Pitch', type: 'float', defaultValue: 1 },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    properties: [],
    color: '#FF8C69',
  },
  {
    type: 'action.particle',
    name: 'Spawn Particles',
    category: 'action',
    description: 'Spawn a particle effect',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'effect', name: 'Effect', type: 'asset' },
      { id: 'position', name: 'Position', type: 'vector3', defaultValue: [0, 0, 0] },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    properties: [],
    color: '#FF8C69',
  },
  {
    type: 'action.log',
    name: 'Log',
    category: 'action',
    description: 'Log a message to console',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'message', name: 'Message', type: 'string' },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    properties: [
      { name: 'level', type: 'string', defaultValue: 'info', options: [
        { value: 'info', label: 'Info' },
        { value: 'warn', label: 'Warning' },
        { value: 'error', label: 'Error' },
      ]},
    ],
    color: '#FF8C69',
  },

  // SUB-GRAPH NODES
  {
    type: 'subgraph.call',
    name: 'Call Sub-Graph',
    category: 'subgraph',
    description: 'Call a reusable sub-graph',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    properties: [
      { name: 'subGraphId', type: 'string', defaultValue: '', description: 'ID of sub-graph to call' },
    ],
    color: '#9370DB',
  },
  {
    type: 'subgraph.input',
    name: 'Sub-Graph Input',
    category: 'subgraph',
    description: 'Input parameter for sub-graph',
    inputs: [],
    outputs: [
      { id: 'value', name: 'Value', type: 'any' },
    ],
    properties: [
      { name: 'paramName', type: 'string', defaultValue: '', description: 'Parameter name' },
      { name: 'paramType', type: 'string', defaultValue: 'any', options: [
        { value: 'any', label: 'Any' },
        { value: 'bool', label: 'Bool' },
        { value: 'int', label: 'Int' },
        { value: 'float', label: 'Float' },
        { value: 'vector3', label: 'Vector3' },
      ]},
      { name: 'defaultValue', type: 'any', defaultValue: null },
    ],
    color: '#9370DB',
  },
  {
    type: 'subgraph.output',
    name: 'Sub-Graph Output',
    category: 'subgraph',
    description: 'Output return value for sub-graph',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'value', name: 'Value', type: 'any' },
    ],
    outputs: [],
    properties: [
      { name: 'outputName', type: 'string', defaultValue: '', description: 'Output name' },
    ],
    color: '#9370DB',
  },

  // SCRIPT NODES
  {
    type: 'script.define',
    name: 'Script Function',
    category: 'script',
    description: 'Define a reusable script function',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
    ],
    properties: [
      { name: 'functionName', type: 'string', defaultValue: '', description: 'Function name' },
      { name: 'code', type: 'string', defaultValue: '', description: 'JavaScript/TypeScript code' },
    ],
    color: '#DA70D6',
  },

  // NPC / URGE NODES (Phase 5.3)
  {
    type: 'urge.getThirst',
    name: 'Get Thirst',
    category: 'data',
    description: 'Read an agent thirst level (0-100)',
    inputs: [
      { id: 'entity', name: 'Entity', type: 'entity' },
    ],
    outputs: [
      { id: 'value', name: 'Value', type: 'float' },
    ],
    properties: [],
    color: '#45B7D1',
  },
  {
    type: 'urge.getSleepPressure',
    name: 'Get Sleep Pressure',
    category: 'data',
    description: 'Read an agent sleep pressure level (0-100)',
    inputs: [
      { id: 'entity', name: 'Entity', type: 'entity' },
    ],
    outputs: [
      { id: 'value', name: 'Value', type: 'float' },
    ],
    properties: [],
    color: '#45B7D1',
  },
  {
    type: 'urge.getSocialNeed',
    name: 'Get Social Need',
    category: 'data',
    description: 'Read an agent social need level (0-100)',
    inputs: [
      { id: 'entity', name: 'Entity', type: 'entity' },
    ],
    outputs: [
      { id: 'value', name: 'Value', type: 'float' },
    ],
    properties: [],
    color: '#45B7D1',
  },
  {
    type: 'urge.getFear',
    name: 'Get Fear',
    category: 'data',
    description: 'Read an agent fear level (0-100)',
    inputs: [
      { id: 'entity', name: 'Entity', type: 'entity' },
    ],
    outputs: [
      { id: 'value', name: 'Value', type: 'float' },
    ],
    properties: [],
    color: '#45B7D1',
  },
  {
    type: 'urge.getCuriosity',
    name: 'Get Curiosity',
    category: 'data',
    description: 'Read an agent curiosity level (0-100)',
    inputs: [
      { id: 'entity', name: 'Entity', type: 'entity' },
    ],
    outputs: [
      { id: 'value', name: 'Value', type: 'float' },
    ],
    properties: [],
    color: '#45B7D1',
  },

  // NPC / CONDITION NODES (Phase 5.3)
  {
    type: 'condition.hasCondition',
    name: 'Has Condition',
    category: 'data',
    description: 'Check if an agent has a condition/disorder',
    inputs: [
      { id: 'entity', name: 'Entity', type: 'entity' },
      { id: 'conditionId', name: 'Condition ID', type: 'string' },
    ],
    outputs: [
      { id: 'has', name: 'Has', type: 'bool' },
    ],
    properties: [],
    color: '#45B7D1',
  },
  {
    type: 'condition.applyTreatment',
    name: 'Apply Treatment',
    category: 'action',
    description: 'Apply a treatment item to an agent',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'entity', name: 'Entity', type: 'entity' },
      { id: 'treatmentId', name: 'Treatment ID', type: 'string' },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'success', name: 'Success', type: 'bool' },
    ],
    properties: [],
    color: '#FF8C69',
  },

  // NPC / DIALOGUE NODES (Phase 5.3)
  {
    type: 'dialogue.startDialogue',
    name: 'Start Dialogue',
    category: 'action',
    description: 'Start a dialogue with an agent',
    inputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'entity', name: 'Entity', type: 'entity' },
      { id: 'dialogueId', name: 'Dialogue ID', type: 'string' },
    ],
    outputs: [
      { id: 'exec', name: '', type: 'exec' },
      { id: 'nodeData', name: 'Node Data', type: 'string' },
    ],
    properties: [],
    color: '#FF8C69',
  },
  {
    type: 'dialogue.getCurrentNode',
    name: 'Get Dialogue Node',
    category: 'data',
    description: 'Get the current dialogue node for an agent',
    inputs: [
      { id: 'entity', name: 'Entity', type: 'entity' },
    ],
    outputs: [
      { id: 'nodeData', name: 'Node Data', type: 'string' },
    ],
    properties: [],
    color: '#45B7D1',
  },
];

/** Find node definition by type */
export function getNodeDefinition(type: string): VisualScriptNodeDefinition | undefined {
  return VISUAL_SCRIPT_STDLIB.find(d => d.type === type);
}

/** Create a default node instance from definition */
export function createNodeFromDefinition(def: VisualScriptNodeDefinition, position = { x: 0, y: 0 }): any {
  return {
    id: `node_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    type: def.type,
    name: def.name,
    position,
    inputs: def.inputs.map(p => ({ ...p, value: p.defaultValue })),
    outputs: def.outputs.map(p => ({ ...p })),
    properties: Object.fromEntries(def.properties.map(p => [p.name, p.defaultValue])),
  };
}

/** Validate graph structure */
export function validateGraph(graph: VisualScriptGraph): { valid: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Check for orphan nodes (not connected to any entry point)
  const reachableNodes = new Set<string>();
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
  const edgeMap = new Map<string, VisualScriptEdge[]>();
  
  for (const edge of graph.edges) {
    if (!edgeMap.has(edge.fromNodeId)) edgeMap.set(edge.fromNodeId, []);
    edgeMap.get(edge.fromNodeId)!.push(edge);
  }

  // Traverse from entry points
  function traverse(nodeId: string) {
    if (reachableNodes.has(nodeId)) return;
    reachableNodes.add(nodeId);
    const edges = edgeMap.get(nodeId) || [];
    for (const edge of edges) {
      traverse(edge.toNodeId);
    }
  }

  for (const entryId of graph.entryPoints) {
    traverse(entryId);
  }

  for (const node of graph.nodes) {
    if (!reachableNodes.has(node.id)) {
      warnings.push(`Node "${node.name}" (${node.id}) is not reachable from any entry point`);
    }
  }

  // Validate edges connect valid ports
  for (const edge of graph.edges) {
    const fromNode = nodeMap.get(edge.fromNodeId);
    const toNode = nodeMap.get(edge.toNodeId);
    if (!fromNode) errors.push(`Edge ${edge.id}: fromNode ${edge.fromNodeId} not found`);
    if (!toNode) errors.push(`Edge ${edge.id}: toNode ${edge.toNodeId} not found`);
    if (fromNode && toNode) {
      const fromPort = fromNode.outputs.find(p => p.id === edge.fromPortId);
      const toPort = toNode.inputs.find(p => p.id === edge.toPortId);
      if (!fromPort) errors.push(`Edge ${edge.id}: fromPort ${edge.fromPortId} not found on node ${fromNode.id}`);
      if (!toPort) errors.push(`Edge ${edge.id}: toPort ${edge.toPortId} not found on node ${toNode.id}`);
      if (fromPort && toPort && !canConnect(fromPort.type, toPort.type)) {
        warnings.push(`Edge ${edge.id}: connecting ${fromPort.type} to ${toPort.type} may not be safe`);
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

function canConnect(fromType: string, toType: string): boolean {
  if (fromType === toType) return true;
  if (fromType === 'any' || toType === 'any') return true;
  const numeric = ['int', 'float'];
  if (numeric.includes(fromType) && numeric.includes(toType)) return true;
  const vectors = ['vector2', 'vector3', 'vector4'];
  if (vectors.includes(fromType) && vectors.includes(toType)) return true;
  if (fromType === 'entity' && toType === 'string') return true;
  return false;
}