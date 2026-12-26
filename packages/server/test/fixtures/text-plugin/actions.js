module.exports = t => {
  const lines = { key: 'lines', label: t('lines'), type: 'textarea', dataType: 'string[]', required: true };
  const category = t('category', 'Text');
  return [
    {
      name: 'join_lines',
      label: t('label'),
      description: t('description', 'Join text.'),
      category,
      icon: 'Text',
      properties: [
        lines,
        { key: 'separator', label: t('Separator'), type: 'text', dataType: 'string',
          default: ', ', required: true, toolRequired: false },
      ],
      outputs: [{ key: 'text', type: 'string' }],
      customView: {
        type: 'react',
        sourceCode: 'export default function View({ data }) { return <output>{data.text}</output> }',
      },
      customViewMinSize: { width: 260, height: 190 },
      async run({ config }, { lines, separator = ', ' }) {
        return { text: config.prefix + lines.join(separator) };
      },
    },
    {
      name: 'count_lines',
      label: t('count', 'Count lines'),
      description: t('countDescription', 'Count text lines.'),
      category,
      icon: 'List',
      tool: false,
      properties: [lines],
      outputs: [{ key: 'count', type: 'number' }],
      async run(_context, { lines }) {
        return { count: lines.length };
      },
    },
  ];
};
