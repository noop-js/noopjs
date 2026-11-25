export const rule = {
  meta: {
    type: 'suggestion' as const,
    docs: {
      description:
        'Require an explicit trusted region for dangerouslySetInnerHTML. NoopJS disables it at compile time unless allowUnsafeHTML is enabled.',
      recommended: true,
    },
    schema: [],
    messages: {
      dangerous:
        'dangerouslySetInnerHTML requires allowUnsafeHTML in the build and a server-authored value. Prefer JSX children; disable this rule per line only for a reviewed trusted region.',
    },
  },
  create(context: any) {
    return {
      JSXAttribute(node: any) {
        if (
          node.name.type === 'JSXIdentifier' &&
          node.name.name === 'dangerouslySetInnerHTML'
        ) {
          context.report({ node, messageId: 'dangerous' });
        }
      },
    };
  },
};
