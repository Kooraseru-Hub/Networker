# Discovery probes

The prior Studio experiments established analyzer-visible child membership and runtime loading. The remaining question is automatic heterogeneous export inference: a ModuleScript instance type is not the type of the value returned by require.

The first production iteration intentionally uses a uniform event constructor contract. Do not add Request to the root type by pretending its return type is an EventEndpoint. Resolve heterogeneous inference or choose an explicitly reviewed alternative first.
