/**
 * Disallow app-level raw DOM sinks inside .noop components.
 *
 * The compiler can only guarantee XSS-freedom for code that goes through the
 * framework's sinks. `el.innerHTML = …`, `document.write` and `eval` bypass
 * that guarantee (and Trusted Types will block them in a hardened deployment).
 */
export const rule = {
  meta: {
    type: 'problem' as const,
    docs: {
      description:
        'Disallow direct innerHTML/outerHTML assignment, document.write and eval in NoopJS components.',
      recommended: true,
    },
    schema: [],
    messages: {
      innerHTML:
        'Direct {{prop}} assignment bypasses NoopJS escaping. Use JSX children or an explicit trusted raw region (allowUnsafeHTML).',
      documentWrite:
        'document.write parses strings as markup and cannot be made safe. Build DOM nodes instead.',
      eval: 'Dynamic code execution is incompatible with a strict CSP and Trusted Types.',
    },
  },
  create(context: any) {
    return {
      AssignmentExpression(node: any) {
        const left = node.left;
        if (left?.type !== 'MemberExpression' || left.computed) return;
        const prop = left.property?.name;
        if (prop === 'innerHTML' || prop === 'outerHTML') {
          context.report({ node, messageId: 'innerHTML', data: { prop } });
        }
      },
      CallExpression(node: any) {
        const callee = node.callee;
        if (callee?.type === 'Identifier' && callee.name === 'eval') {
          context.report({ node, messageId: 'eval' });
          return;
        }
        if (callee?.type === 'NewExpression' || callee?.type === 'Identifier') {
          if (callee.name === 'Function') context.report({ node, messageId: 'eval' });
          return;
        }
        if (
          callee?.type === 'MemberExpression' &&
          !callee.computed &&
          callee.object?.type === 'Identifier' &&
          callee.object.name === 'document' &&
          (callee.property?.name === 'write' || callee.property?.name === 'writeln')
        ) {
          context.report({ node, messageId: 'documentWrite' });
        }
      },
      NewExpression(node: any) {
        if (node.callee?.type === 'Identifier' && node.callee.name === 'Function') {
          context.report({ node, messageId: 'eval' });
        }
      },
    };
  },
};
