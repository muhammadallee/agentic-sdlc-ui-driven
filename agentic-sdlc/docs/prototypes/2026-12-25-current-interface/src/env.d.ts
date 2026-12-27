declare module 'virtual:data' {
  export const Input: unknown
  export function simulatedQuestions(doc: unknown): import('../../../../ui/src/types').Question[]
}
declare module '*.yaml?raw' {
  const yaml: string
  export default yaml
}
declare module '*/yaml/browser/index.js' {
  export const parse: typeof import('../../../../engine/node_modules/yaml').parse
}
