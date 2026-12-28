/**
 * Local ESLint rules for the Bourse PWA.
 * no-floating-promises: flags un-awaited calls to known async functions when they are
 * not wrapped in `void` and do not end with `.catch/.then/.finally`.
 */
function rootIdentifier(node) {
  let current = node;
  for (;;) {
    if (!current) return null;
    if (current.type === 'ChainExpression') {
      current = current.expression;
      continue;
    }
    if (current.type === 'MemberExpression' || current.type === 'OptionalMemberExpression') {
      current = current.object;
      continue;
    }
    break;
  }
  return current?.type === 'Identifier' ? current : null;
}

const MUTATING_METHODS = new Set(['set', 'add', 'delete', 'clear']);

export default {
  rules: {
    'no-direct-state-mutation': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow direct writes to app state outside store/initialState' },
        schema: [],
        messages: {
          direct:
            'Do not mutate state directly ({{kind}}); use store.setState() or store.mutate((draft) => ...).',
        },
      },
      create(context) {
        function checkRoot(node, kind) {
          const root = rootIdentifier(node);
          if (root?.name === 'state') {
            context.report({ node, messageId: 'direct', data: { kind } });
          }
        }
        return {
          AssignmentExpression(node) {
            checkRoot(node.left, 'assignment');
          },
          UpdateExpression(node) {
            checkRoot(node.argument, 'update');
          },
          UnaryExpression(node) {
            if (node.operator === 'delete') checkRoot(node.argument, 'delete');
          },
          CallExpression(node) {
            const callee = node.callee;
            if (callee?.type !== 'MemberExpression') return;
            const property = callee.computed ? null : callee.property?.name;
            if (!MUTATING_METHODS.has(property)) return;
            checkRoot(callee.object, `state.${property}()`);
          },
        };
      },
    },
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
