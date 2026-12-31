--!strict

const Workloads = require("./Workloads")

-- Source and reviewed PR execution share one matrix implementation.
return table.freeze({ Run = Workloads.RunSource })
