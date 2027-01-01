export const tabIds = (name: string, value: string) => ({ tab: `${name}-tab-${value}`, panel: `${name}-panel-${value}` });

/** For the element with the contents of a tab: `<div {...tabPanel('settings', tab)}>`, with the `name` of its <Tabs>. */
export const tabPanel = (name: string, value: string) => {
  const { tab, panel } = tabIds(name, value);
  return { role: 'tabpanel', id: panel, 'aria-labelledby': tab } as const;
};
