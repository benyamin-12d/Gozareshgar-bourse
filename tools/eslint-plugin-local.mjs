/**
 * Local ESLint rules for the Bourse PWA.
 * no-floating-promises: flags un-awaited calls to known async functions when they are
 * not wrapped in `void` and do not end with `.catch/.then/.finally`.
 */
export default {
  rules: {
    'no-floating-promises': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow floating promises for known async handlers' },
        schema: [
          {
            type: 'object',
            properties: {
              names: { type: 'array', items: { type: 'string' } },
            },
            additionalProperties: false,
          },
        ],
        messages: {
          floating:
            'Promise returned by {{name}} must be awaited, marked with void, or handled with .catch().',
        },
      },
      create(context) {
        const names = new Set(context.options[0]?.names || []);
        return {
          ExpressionStatement(node) {
            let expression = node.expression;
            while (expression && expression.type === 'ChainExpression') {
              expression = expression.expression;
            }
            if (!expression || expression.type !== 'CallExpression') return;
            const callee = expression.callee;
            if (callee?.type === 'MemberExpression' && !callee.computed) {
              const property = callee.property?.name;
              if (property === 'catch' || property === 'then' || property === 'finally') return;
              if (names.has(property)) {
                context.report({ node, messageId: 'floating', data: { name: property } });
              }
              return;
            }
            if (callee?.type === 'Identifier' && names.has(callee.name)) {
              context.report({ node, messageId: 'floating', data: { name: callee.name } });
            }
          },
        };
      },
    },
  },
};
