function updateActiveTabView(tabs, activeId, bounds, previousActiveId, previousBounds) {
  const activeTab = tabs.get(activeId);
  if (!activeTab) {
    return { activeId: previousActiveId, bounds: previousBounds };
  }

  if (previousActiveId !== activeId) {
    const previousTab = tabs.get(previousActiveId);
    if (previousTab) {
      previousTab.view.setVisible(false);
    }

    activeTab.view.setBounds(bounds);
    activeTab.view.setVisible(true);
    return { activeId, bounds: { ...bounds } };
  }

  const boundsChanged =
    !previousBounds ||
    !["x", "y", "width", "height"].every((key) => previousBounds[key] === bounds[key]);
  if (boundsChanged) {
    activeTab.view.setBounds(bounds);
    return { activeId, bounds: { ...bounds } };
  }

  return { activeId, bounds: previousBounds };
}

module.exports = { updateActiveTabView };
