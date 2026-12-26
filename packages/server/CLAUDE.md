JSON 读改写没有事务或锁，同一资源的写入由业务层串行化。测试先隔离 `FLOW_SPACES_DATA_DIR`，避免碰到真实工作区。
