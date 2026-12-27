/** Visual Scripting System - Core Types
 *  Node-based visual scripting for gameplay logic.
 *  Supports event, flow, data, action, and custom nodes.
 */

export interface VisualScriptGraph {
  id: string;
  name: string;
  version: number;
  nodes: VisualScriptNode[];
  edges: VisualScriptEdge[];
  variables: VisualScriptVariable[];
  entryPoints: string[]; // node IDs that are entry points
  subGraphs: VisualScriptGraph[]; // nested sub-graphs
}

export interface VisualScriptNode {
  id: string;
  type: VisualScriptNodeType;
  name: string;
  position: { x: number; y: number };
  inputs: VisualScriptPort[];
  outputs: VisualScriptPort[];
  properties: Record<string, any>; // node-specific config
  subGraphId?: string; // if this node is a sub-graph reference
  isBreakpoint?: boolean;
  isDisabled?: boolean;
  doc?: string; // documentation tooltip
}

export type VisualScriptNodeType =
  // Event nodes
  | 'event.onTick'
  | 'event.onStart'
  | 'event.onTrigger'
  | 'event.onCollision'
  | 'event.onKeyPress'
  | 'event.onCustom'
  // Flow nodes
  | 'flow.branch'
  | 'flow.sequence'
  | 'flow.loop'
  | 'flow.switch'
  | 'flow.wait'
  | 'flow.custom'
  // Data nodes
  | 'data.getVariable'
  | 'data.setVariable'
  | 'data.math'
  | 'data.vector'
  | 'data.random'
  | 'data.compare'
  // Action nodes
  | 'action.spawn'
  | 'action.move'
  | 'action.rotate'
  | 'action.scale'
  | 'action.sound'
  | 'action.particle'
  | 'action.log'
  | 'action.wait'
  | 'action.custom'
  // Sub-graph
  | 'subgraph.call'
  | 'subgraph.input'
  | 'subgraph.output'
  // Custom script
  | 'script.define'
  | 'script.call';

export interface VisualScriptPort {
  id: string;
  name: string;
  type: VisualScriptPortType;
  defaultValue?: any;
  isArray?: boolean;
  description?: string;
}

export type VisualScriptPortType =
  | 'exec'      // execution flow
  | 'bool'
  | 'int'
  | 'float'
  | 'vector2'
  | 'vector3'
  | 'vector4'
  | 'color'
  | 'string'
  | 'entity'    // entity reference
  | 'asset'     // asset reference
  | 'any';      // generic

export interface VisualScriptEdge {
  id: string;
  fromNodeId: string;
  fromPortId: string;
  toNodeId: string;
  toPortId: string;
}

export interface VisualScriptVariable {
  id: string;
  name: string;
  type: VisualScriptPortType;
  defaultValue: any;
  isPublic: boolean; // exposed to inspector
  description?: string;
}

export interface VisualScriptExecutionContext {
  graph: VisualScriptGraph;
  variables: Map<string, any>;
  entityId?: string; // entity running this script
  deltaTime: number;
  time: number;
  frame: number;
  breakpoints: Set<string>;
  callStack: VisualScriptCallFrame[];
  watchVariables: Map<string, any>;
  isStepping: boolean;
  stepMode: 'into' | 'over' | 'out';
}

export interface VisualScriptCallFrame {
  nodeId: string;
  graphId: string;
  instructionPointer: number; // which output exec port we're at
  localVariables: Map<string, any>;
  parentFrameId?: string;
}

export interface VisualScriptNodeDefinition {
  type: VisualScriptNodeType;
  name: string;
  category: 'event' | 'flow' | 'data' | 'action' | 'subgraph' | 'script';
  description: string;
  inputs: VisualScriptPort[];
  outputs: VisualScriptPort[];
  properties: VisualScriptProperty[];
  color: string; // UI color
  icon?: string;
}

export interface VisualScriptProperty {
  name: string;
  type: VisualScriptPortType;
  defaultValue: any;
  description: string;
  options?: { value: any; label: string }[]; // for enums
  min?: number;
  max?: number;
  step?: number;
}

// Port type compatibility
export function canConnect(fromType: VisualScriptPortType, toType: VisualScriptPortType): boolean {
  if (fromType === toType) return true;
  if (fromType === 'any' || toType === 'any') return true;
  
  // Numeric conversions
  const numericTypes = ['int', 'float'];
  if (numericTypes.includes(fromType) && numericTypes.includes(toType)) return true;
  
  // Vector conversions
  const vectorTypes = ['vector2', 'vector3', 'vector4'];
  if (vectorTypes.includes(fromType) && vectorTypes.includes(toType)) return true;
  
  // Entity to string (for debugging)
  if (fromType === 'entity' && toType === 'string') return true;
  
  return false;
}

export function getDefaultValue(type: VisualScriptPortType): any {
  switch (type) {
    case 'exec': return null;
    case 'bool': return false;
    case 'int': return 0;
    case 'float': return 0.0;
    case 'vector2': return [0, 0];
    case 'vector3': return [0, 0, 0];
    case 'vector4': return [0, 0, 0, 0];
    case 'color': return [1, 1, 1, 1];
    case 'string': return '';
    case 'entity': return null;
    case 'asset': return null;
    case 'any': return null;
    default: return null;
  }
}

export function typeToColor(type: VisualScriptPortType): string {
  switch (type) {
    case 'exec': return '#FF6B6B';      // red
    case 'bool': return '#4ECDC4';      // teal
    case 'int': return '#45B7D1';       // blue
    case 'float': return '#45B7D1';     // blue
    case 'vector2': return '#FFA07A';   // light salmon
    case 'vector3': return '#FF8C69';   // salmon
    case 'vector4': return '#FF7F50';   // coral
    case 'color': return '#DA70D6';     // orchid
    case 'string': return '#98D8C8';    // mint
    case 'entity': return '#FFD700';    // gold
    case 'asset': return '#9370DB';     // medium purple
    case 'any': return '#C0C0C0';       // silver
    default: return '#888888';
  }
}